import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import { searchPlanIt } from './planit.js';
import { geocodePostcode } from './geocode.js';
import { getApplications, getApplication, readInventory } from './storage.js';
import { downloadQueue } from './queue.js';
import { resolveAuthority, DEFAULT_AUTHORITY_ID } from './authorities.js';
import { setFlags, readActivity, setDocFlags } from './userData.js';
import { getDownloadsDir, getUiDistDir } from './config.js';
import { SEARCH_FILTER_KEYS, SORT_FIELDS } from './types.js';
import { selectSyncApps } from './decision.js';
import { documentSearchRouter } from './search/routes.js';
import { insightsRouter } from './insights/routes.js';
import { reviewRouter } from './insights/routes.review.js';
import { keyDocumentsRouter } from './keyDocuments.routes.js';
import { createMcpRouter } from './mcp/http.js';
import { listSavedSearches, getSavedSearch, saveSearch, deleteSavedSearch, recordSearchRun } from './savedSearches.js';
import { normalizeRadius } from './radius.js';
import type { SearchFilters, SortSpec, ApplicationFlags, DocumentFlags, QueueItem, ApplicationMeta } from './types.js';

function enqueueApplications(apps: ApplicationMeta[]): QueueItem[] {
  return apps.map((a) => downloadQueue.enqueue(a.reference, a.authorityId || DEFAULT_AUTHORITY_ID));
}

// Keep only known filter keys with a non-empty value, so callers can pass
// arbitrary query/body objects without leaking unknown or blank entries into a
// saved search. Numeric values are coerced to strings because number inputs
// (such as the "last N days" fields) are bound as numbers in the UI.
export function sanitizeFilters(input: unknown): SearchFilters {
  const filters: SearchFilters = {};
  if (input && typeof input === 'object') {
    for (const key of SEARCH_FILTER_KEYS) {
      const value = (input as Record<string, unknown>)[key];
      if (typeof value === 'string' && value !== '') {
        filters[key] = value;
      } else if (typeof value === 'number' && Number.isFinite(value)) {
        filters[key] = String(value);
      }
    }
  }
  return filters;
}

// Validate a sort field/order pair against the whitelist, defaulting to newest
// first by start_date when absent or invalid.
function sanitizeSort(input: unknown): SortSpec {
  const field = (input as Record<string, unknown> | undefined)?.field;
  const order = (input as Record<string, unknown> | undefined)?.order;
  if (typeof field !== 'string' || !(SORT_FIELDS as readonly string[]).includes(field)) {
    return { field: 'start_date', order: 'desc' };
  }
  return { field: field as SortSpec['field'], order: order === 'asc' ? 'asc' : 'desc' };
}

export function createApp(): express.Express {
  const app = express();
  app.use(cors());
  app.use(express.json());

  // Tools call this server's own loopback API, so the running process stays the
  // single owner of downloads and scans.
  app.use(createMcpRouter({ token: process.env.PLANBROWSER_TOKEN }));

  app.get('/api/search', async (req, res) => {
    try {
      const postcode = req.query.postcode as string;
      const radius = normalizeRadius(req.query.radius);
      if (!postcode) {
        return res.status(400).json({ error: 'Postcode is required' });
      }
      const filters = sanitizeFilters(req.query);
      const sort = sanitizeSort({ field: req.query.sort, order: req.query.order });
      const data = await searchPlanIt(postcode, radius, filters, sort);
      res.json(data);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/geocode', async (req, res) => {
    try {
      const postcode = typeof req.query.postcode === 'string' ? req.query.postcode : '';
      if (!postcode.trim()) {
        return res.status(400).json({ error: 'Postcode is required' });
      }
      const location = await geocodePostcode(postcode);
      res.json({ location });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/download', (req, res) => {
    try {
      const { reference, authority, listOnly } = req.body;
      if (!reference) {
        return res.status(400).json({ error: 'Reference is required' });
      }
      const resolved = resolveAuthority(authority);
      const item = downloadQueue.enqueue(reference, resolved.id, { listOnly: listOnly === true });
      res.json({ success: true, item, authority: resolved });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/queue', (req, res) => {
    res.json(downloadQueue.getQueue());
  });

  app.post('/api/queue/clear', (req, res) => {
    downloadQueue.clearCompleted();
    res.json({ success: true });
  });

  app.post('/api/queue/:id/retry', (req, res) => {
    const item = downloadQueue.retry(req.params.id);
    if (!item) {
      return res.status(404).json({ error: 'Failed queue item not found' });
    }
    res.json({ success: true, item });
  });

  app.post('/api/queue/:id/cancel', (req, res) => {
    const item = downloadQueue.cancel(req.params.id);
    if (!item) {
      return res.status(404).json({ error: 'Cancellable queue item not found' });
    }
    res.json({ success: true, item });
  });

  app.post('/api/queue/:id/requeue', (req, res) => {
    const item = downloadQueue.requeue(req.params.id);
    if (!item) {
      return res.status(404).json({ error: 'Cancelled queue item not found' });
    }
    res.json({ success: true, item });
  });

  app.get('/api/applications', (req, res) => {
    try {
      const apps = getApplications();
      res.json(apps);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.patch('/api/applications/:ref', (req, res) => {
    try {
      const ref = req.params.ref;
      const body = req.body ?? {};
      let authorityId: string | undefined;
      if (typeof body.authority === 'string' && body.authority) {
        try {
          authorityId = resolveAuthority(body.authority).id;
        } catch (e) {
          return res.status(400).json({ error: (e as Error).message });
        }
      }
      const flags: Partial<ApplicationFlags> = {};
      if (typeof body.starred === 'boolean') {
        flags.starred = body.starred;
      }
      if (typeof body.archived === 'boolean') {
        flags.archived = body.archived;
      }
      if (typeof body.customName === 'string') {
        if (body.customName.length > 120) {
          return res.status(400).json({ error: 'Name must be 120 characters or fewer' });
        }
        flags.customName = body.customName;
      }
      const updated = setFlags(ref, authorityId, flags);
      res.json({ success: true, flags: updated });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.patch('/api/documents', (req, res) => {
    try {
      const body = req.body ?? {};
      const { reference, filename } = body;
      if (typeof reference !== 'string' || !reference) {
        return res.status(400).json({ error: 'Reference is required' });
      }
      if (typeof filename !== 'string' || !filename) {
        return res.status(400).json({ error: 'Filename is required' });
      }
      let authorityId: string | undefined;
      if (typeof body.authority === 'string' && body.authority) {
        try {
          authorityId = resolveAuthority(body.authority).id;
        } catch (e) {
          return res.status(400).json({ error: (e as Error).message });
        }
      }
      const flags: Partial<DocumentFlags> = {};
      if (typeof body.starred === 'boolean') {
        flags.starred = body.starred;
      }
      if (typeof body.note === 'string') {
        flags.note = body.note;
      }
      const updated = setDocFlags(reference, authorityId, filename, flags);
      res.json({ success: true, flags: updated });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/feed', (req, res) => {
    try {
      const events = readActivity();
      const appsById = new Map(
        getApplications().map((a) => [`${a.authorityId || DEFAULT_AUTHORITY_ID}/${a.reference}`, a]),
      );
      res.json(
        events.map((e) => ({
          ...e,
          application: appsById.get(`${e.authorityId || DEFAULT_AUTHORITY_ID}/${e.reference}`) ?? null,
        })),
      );
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/sync', (req, res) => {
    try {
      const body = req.body ?? {};
      const starred = body.starred === true;
      const awaitingDecision = body.awaitingDecision === true;
      const all = body.all === true;
      const apps = selectSyncApps(getApplications(), { starred, awaitingDecision, all });
      const items = enqueueApplications(apps);
      res.json({ success: true, queued: items.length, items });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/sync-starred', (req, res) => {
    try {
      const items = enqueueApplications(selectSyncApps(getApplications(), { starred: true, awaitingDecision: false }));
      res.json({ success: true, queued: items.length, items });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/saved-searches', (req, res) => {
    try {
      res.json(listSavedSearches());
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/saved-searches', (req, res) => {
    try {
      const body = req.body ?? {};
      const postcode = typeof body.postcode === 'string' ? body.postcode : '';
      if (!postcode) {
        return res.status(400).json({ error: 'Postcode is required' });
      }
      const radius = normalizeRadius(body.radius);
      const saved = saveSearch({
        postcode,
        radius,
        filters: sanitizeFilters(body.filters),
        sort: sanitizeSort(body.sort),
      });
      res.json(saved);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete('/api/saved-searches/:id', (req, res) => {
    try {
      const deleted = deleteSavedSearch(req.params.id);
      if (!deleted) {
        return res.status(404).json({ error: 'Saved search not found' });
      }
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/saved-searches/:id/run', async (req, res) => {
    try {
      const search = getSavedSearch(req.params.id);
      if (!search) {
        return res.status(404).json({ error: 'Saved search not found' });
      }
      const data = await searchPlanIt(search.postcode, search.radius, search.filters, search.sort);
      const records = Array.isArray(data.records) ? data.records : [];
      const references = records.map((r: { uid: string }) => r.uid);
      const previousReferences = search.lastReferences ?? [];
      recordSearchRun(search.id, references);
      res.json({ records, previousReferences, total: data.total });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/applications/:ref', (req, res) => {
    try {
      const ref = req.params.ref;
      const rawAuthority = typeof req.query.authority === 'string' ? req.query.authority : undefined;
      let authorityId: string | undefined;
      if (rawAuthority) {
        try {
          authorityId = resolveAuthority(rawAuthority).id;
        } catch {
          // Unknown authority filter: fall back to searching all authorities
        }
      }
      const record = getApplication(ref, authorityId);
      if (record) {
        res.json(record);
      } else {
        res.status(404).json({ error: 'Application not found' });
      }
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Search a single application's documents by content
  app.use(documentSearchRouter);

  // A list-only read of an application's document table, taken from the portal
  // without downloading any files. Also reports a read that is running or that
  // failed, so a caller can wait rather than starting the same read again. The
  // authority is resolved here, which is what lets the queue item be matched
  // exactly: the same reference exists in several authorities.
  app.get('/api/applications/:ref/documents/list', (req, res) => {
    const rawAuthority = typeof req.query.authority === 'string' ? req.query.authority : undefined;
    let authorityId: string | undefined;
    if (rawAuthority) {
      try {
        authorityId = resolveAuthority(rawAuthority).id;
      } catch {
        // Unknown authority: fall back to searching all authorities
      }
    }

    const inventory = readInventory(req.params.ref, authorityId);
    if (inventory) {
      res.json({ status: 'ready', inventory });
      return;
    }

    const item = downloadQueue
      .getQueue()
      .find(
        (queued) =>
          queued.listOnly === true &&
          queued.reference === req.params.ref &&
          (!authorityId || queued.authorityId === authorityId),
      );
    if (item?.status === 'failed') {
      res.json({ status: 'failed', error: item.error ?? 'The portal read failed.' });
      return;
    }
    if (item && (item.status === 'pending' || item.status === 'in_progress')) {
      res.json({ status: 'queued', item });
      return;
    }
    res.json({ status: 'none' });
  });

  // The ranked shortlist behind the viewer's Key Documents tab, shared with
  // the MCP tools and CLI.
  app.use(keyDocumentsRouter);

  // Automatically-derived summary + most relevant images/plans/renders
  app.use(insightsRouter);
  // Review tooling; always registered, reachable only by knowing the URL.
  app.use(reviewRouter);

  // Serve static documents
  app.use('/api/documents', express.static(getDownloadsDir()));

  // Serve the built web UI when present. In local dev the Vite dev server
  // serves the UI and proxies /api here (and never hits this for non-API
  // routes), so this is harmless. It is what makes both the Docker container
  // and the Electron app serve their own copy of the UI.
  if (fs.existsSync(getUiDistDir())) {
    app.use(express.static(getUiDistDir()));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) {
        return next();
      }
      // Use a root-relative sendFile: an absolute path through sendFile is
      // treated as a dotfile and rejected when the app lives under a hidden
      // directory (e.g. ~/.paseo/worktrees/...), which would 404 every route.
      res.sendFile('index.html', { root: getUiDistDir() });
    });
  }

  return app;
}
