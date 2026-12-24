import { Router } from 'express';
import { resolveAuthority } from '../authorities.js';
import { resolveApplicationMeta } from '../storage.js';
import { getInsightsState, startInsights } from './jobs.js';
import { insightsQueue } from './queue.js';
import { insightsDir, isValidAssetFile } from './cache.js';

export const insightsRouter = Router();

export function resolveAuthorityId(raw: unknown): string | undefined {
  if (typeof raw === 'string' && raw) {
    try {
      return resolveAuthority(raw).id;
    } catch {
      // Unknown authority: fall back to searching all authorities.
    }
  }
  return undefined;
}

insightsRouter.get('/api/applications/:ref/insights', (req, res) => {
  const authorityId = resolveAuthorityId(req.query.authority);
  const refresh = req.query.refresh !== '0';
  const state = getInsightsState(req.params.ref, authorityId, { refresh });
  if (!state) {
    res.status(404).json({ error: 'Application not found' });
    return;
  }
  if (state.status === 'ready' && state.insights) {
    res.json({ status: 'ready', insights: state.insights, ...(state.stale ? { stale: true } : {}) });
    return;
  }
  if (state.status === 'error') {
    res.json({ status: 'error', error: state.error });
    return;
  }
  // `running` may carry the previous result (or the partial snapshot streamed
  // so far) plus live counters, so the UI can keep images on screen and show
  // real progress while a deep scan or background refresh proceeds.
  res.json({
    status: state.status,
    ...(state.insights ? { insights: state.insights } : {}),
    ...(state.progress ? { progress: state.progress } : {}),
    ...(state.stale ? { stale: true } : {}),
  });
});

// Generation is CPU-heavy (it may render dozens of pages), so this kicks it off
// in the background and returns immediately; the UI polls the GET above.
insightsRouter.post('/api/applications/:ref/insights', (req, res) => {
  const authorityId = resolveAuthorityId(req.body?.authority ?? req.query.authority);
  const found = resolveApplicationMeta(req.params.ref, authorityId);
  if (!found) {
    res.status(404).json({ error: 'Application not found' });
    return;
  }
  startInsights(req.params.ref, authorityId, { force: true, deep: req.body?.deep === true });
  res.json({ status: 'running' });
});

insightsRouter.get('/api/insights/queue', (req, res) => {
  res.json(insightsQueue.getQueue());
});

insightsRouter.post('/api/insights/queue/clear', (req, res) => {
  insightsQueue.clearFinished();
  res.json({ success: true });
});

insightsRouter.post('/api/insights/queue/:id/retry', (req, res) => {
  const item = insightsQueue.retry(req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Failed insights item not found' });
    return;
  }
  res.json({ success: true, item });
});

insightsRouter.post('/api/insights/queue/:id/cancel', (req, res) => {
  const item = insightsQueue.cancel(req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Cancellable insights item not found' });
    return;
  }
  res.json({ success: true, item });
});

insightsRouter.post('/api/insights/queue/:id/requeue', (req, res) => {
  const item = insightsQueue.requeue(req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Cancelled insights item not found' });
    return;
  }
  res.json({ success: true, item });
});

// Serve a generated thumbnail. Only content-addressed asset names are accepted,
// and the path is resolved relative to the app's insights directory.
insightsRouter.get('/api/applications/:ref/insights/images/:file', (req, res) => {
  const authorityId = resolveAuthorityId(req.query.authority);
  const found = resolveApplicationMeta(req.params.ref, authorityId);
  if (!found) {
    res.status(404).end();
    return;
  }
  const file = req.params.file;
  if (!isValidAssetFile(file)) {
    res.status(400).end();
    return;
  }
  res.sendFile(file, { root: insightsDir(found.dir) });
});
