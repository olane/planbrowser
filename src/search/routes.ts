import { Router } from 'express';
import path from 'node:path';
import { searchApplicationDocuments } from './search.js';
import { readDocumentText } from './text.js';
import { resolveAuthority } from '../authorities.js';
import { resolveApplicationMeta } from '../storage.js';

export const documentSearchRouter = Router();

// Characters returned per read when the caller does not ask for a window. Large
// enough for a full planning statement section, small enough for a model's
// context.
const DEFAULT_TEXT_LIMIT = 20000;
const MAX_TEXT_LIMIT = 50000;

function resolveAuthorityParam(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw) {
    return undefined;
  }
  try {
    return resolveAuthority(raw).id;
  } catch {
    // Unknown authority: fall back to searching all authorities.
    return undefined;
  }
}

// Null for a value that is present but not a plain integer, so the route can
// reject it rather than silently guessing.
function countParam(raw: unknown, fallback: number): number | null {
  if (raw === undefined) {
    return fallback;
  }
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    return null;
  }
  return Number(raw);
}

documentSearchRouter.get('/api/applications/:ref/documents/search', async (req, res) => {
  try {
    const reference = req.params.ref;
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    if (!query.trim()) {
      res.json({ hits: [] });
      return;
    }

    const authorityId = resolveAuthorityParam(req.query.authority);

    const hits = await searchApplicationDocuments(reference, authorityId, query);
    res.json({ hits });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Shares the search-text cache, so the first read of a file pays the extraction
// cost and later reads (and content searches) are instant. Only documents listed
// in the application's metadata are served, which keeps the filename out of any
// path join that could escape the application directory.
documentSearchRouter.get('/api/applications/:ref/documents/:filename/text', async (req, res) => {
  try {
    const offset = countParam(req.query.offset, 0);
    const limit = countParam(req.query.limit, DEFAULT_TEXT_LIMIT);
    if (offset === null) {
      res.status(400).json({ error: 'offset must be a non-negative integer' });
      return;
    }
    if (limit === null || limit < 1 || limit > MAX_TEXT_LIMIT) {
      res.status(400).json({ error: `limit must be between 1 and ${MAX_TEXT_LIMIT}` });
      return;
    }

    const found = resolveApplicationMeta(req.params.ref, resolveAuthorityParam(req.query.authority));
    if (!found) {
      res.status(404).json({ error: 'Application not found' });
      return;
    }

    const doc = (found.meta.documents ?? []).find((d) => d.localFilename === req.params.filename);
    if (!doc) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }

    const filePath = path.join(found.dir, doc.localFilename);
    if (!filePath.startsWith(`${found.dir}${path.sep}`)) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }

    const window = await readDocumentText(found.dir, doc, offset, limit);
    if (!window) {
      res.status(404).json({ error: 'Document file is not on disk yet' });
      return;
    }

    res.json({
      filename: doc.localFilename,
      documentType: doc.documentType,
      description: doc.description,
      datePublished: doc.datePublished,
      ...window,
      textAvailable: window.total > 0,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});
