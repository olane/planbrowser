import { Router } from 'express';
import path from 'node:path';
import { searchApplicationDocuments } from './search.js';
import { readDocumentText } from './text.js';
import { startIndexJob } from './indexJob.js';
import { resolveAuthority } from '../authorities.js';
import { resolveApplicationMeta } from '../storage.js';
import { MAX_RENDER_WIDTH, closePdf, isPdf, openPdf, renderPageToPng, type PageCrop } from '../insights/render.js';

export const documentSearchRouter = Router();

// Characters returned per read when the caller does not ask for a window. Large
// enough for a full planning statement section, small enough for a model's
// context.
const DEFAULT_TEXT_LIMIT = 20000;
const MAX_TEXT_LIMIT = 50000;

// Rendered page width. A dense drawing at 1400px runs to over a megabyte once
// base64-encoded, which exceeds what many MCP clients accept in one result, so
// the default stays small and callers raise it, or crop, when they need detail.
const DEFAULT_PAGE_WIDTH = 800;
const MIN_PAGE_WIDTH = 400;
const MAX_PAGE_WIDTH = 2400;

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

// A crop box as fractions of the page: "x,y,width,height". Null for a value that
// is present but not a usable box, so the route can reject it.
function cropParam(raw: unknown): PageCrop | null | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const parts = raw.split(',').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    return null;
  }
  const [x, y, width, height] = parts as [number, number, number, number];
  if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1.0001 || y + height > 1.0001) {
    return null;
  }
  return { x, y, width, height };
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

    const result = await searchApplicationDocuments(reference, resolveAuthorityParam(req.query.authority), query);
    if (!result) {
      res.status(404).json({ error: 'Application not found' });
      return;
    }
    res.json({ hits: result.hits, extraction: result.extraction });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Starts extracting every document's text in the background, or returns the pass
// already running or already finished for this cache. Call it again to poll.
documentSearchRouter.post('/api/applications/:ref/documents/index', (req, res) => {
  const reference = req.params.ref;
  const authorityId = resolveAuthorityParam(req.body?.authority ?? req.query.authority);
  if (!resolveApplicationMeta(reference, authorityId)) {
    res.status(404).json({ error: 'Application not found' });
    return;
  }
  res.json(startIndexJob(reference, authorityId));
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

    const query = typeof req.query.q === 'string' ? req.query.q : undefined;
    const window = await readDocumentText(found.dir, doc, offset, limit, query);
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

// Rasterising reads the whole PDF and burns CPU, so renders are serialised like
// insights scans instead of running in parallel and multiplying memory use.
let renderQueue: Promise<unknown> = Promise.resolve();

function serialisedRender<T>(fn: () => Promise<T>): Promise<T> {
  const run = renderQueue.then(fn, fn);
  renderQueue = run.catch(() => {});
  return run;
}

// Rasterise one page of a document, so a drawing that lives inside a large
// appendix PDF can be shown rather than only described. Only documents listed in
// the application's metadata are rendered, which keeps the filename out of the
// path join.
documentSearchRouter.get('/api/applications/:ref/documents/:filename/page/:page', async (req, res) => {
  const page = countParam(req.params.page, 0);
  if (page === null || page < 1) {
    res.status(400).json({ error: 'page must be a positive integer' });
    return;
  }
  const width = countParam(req.query.width, DEFAULT_PAGE_WIDTH);
  if (width === null || width < MIN_PAGE_WIDTH || width > MAX_PAGE_WIDTH) {
    res.status(400).json({ error: `width must be between ${MIN_PAGE_WIDTH} and ${MAX_PAGE_WIDTH}` });
    return;
  }
  const crop = cropParam(req.query.crop);
  if (crop === null) {
    res.status(400).json({ error: 'crop must be x,y,width,height as fractions of the page, e.g. 0.6,0.8,0.4,0.2' });
    return;
  }
  // A crop keeps its detail by rendering the whole page wider, up to a cap. Past
  // it the region would come back narrower than asked, so refuse rather than
  // return something smaller than the caller requested.
  if (crop && width / crop.width > MAX_RENDER_WIDTH) {
    res.status(400).json({
      error: `crop is too narrow to return at ${width}px: the page would have to be rendered ${Math.ceil(width / crop.width)}px wide, over the ${MAX_RENDER_WIDTH}px limit. Use width ${Math.floor(MAX_RENDER_WIDTH * crop.width)} or less, or a wider crop.`,
    });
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
  if (!isPdf(doc.localFilename)) {
    res.status(400).json({ error: 'Only PDF documents can be rendered as images' });
    return;
  }

  const filePath = path.join(found.dir, doc.localFilename);
  if (!filePath.startsWith(`${found.dir}${path.sep}`)) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }

  try {
    const rendered = await serialisedRender(async () => {
      const pdf = await openPdf(filePath);
      try {
        if (page > pdf.numPages) {
          return { pages: pdf.numPages };
        }
        return { pages: pdf.numPages, png: await renderPageToPng(pdf, page, width, crop) };
      } finally {
        await closePdf(pdf).catch(() => {});
      }
    });
    if (!rendered.png) {
      res.status(404).json({
        error: `Page ${page} is out of range; this document has ${rendered.pages} page${rendered.pages === 1 ? '' : 's'}`,
      });
      return;
    }
    res.setHeader('X-Page-Count', String(rendered.pages));
    res.type('png').send(rendered.png);
  } catch (err: any) {
    if (err?.code === 'ENOENT') {
      res.status(404).json({ error: 'Document file is not on disk yet' });
      return;
    }
    res.status(500).json({ error: `Could not render the page: ${err.message}` });
  }
});
