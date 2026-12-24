import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_AUTHORITY_ID } from './authorities.js';
import { resolveAuthorityId } from './insights/routes.js';
import { readInsights } from './insights/cache.js';
import { rankKeyDocuments } from './keyDocuments.js';
import { resolveApplicationMeta } from './storage.js';

export const keyDocumentsRouter = Router();

keyDocumentsRouter.get('/api/applications/:ref/key-documents', (req, res) => {
  const authorityId = resolveAuthorityId(req.query.authority);
  const found = resolveApplicationMeta(req.params.ref, authorityId);
  if (!found) {
    res.status(404).json({ error: 'Application not found' });
    return;
  }

  const insights = readInsights(found.dir);
  const visualDocuments = new Set((insights?.images ?? []).map((image) => image.localFilename));
  const foundDocuments = new Set((insights?.found ?? []).map((image) => image.localFilename));
  const bytes: Record<string, number> = {};
  for (const doc of found.meta.documents ?? []) {
    try {
      bytes[doc.localFilename] = fs.statSync(path.join(found.dir, doc.localFilename)).size;
    } catch {
      // The metadata can arrive before the file while a download streams in.
    }
  }

  res.json({
    authority: found.meta.authorityId ?? DEFAULT_AUTHORITY_ID,
    documents: rankKeyDocuments(found.meta.documents ?? [], {
      visualDocuments,
      foundDocuments,
      bytes,
    }),
  });
});
