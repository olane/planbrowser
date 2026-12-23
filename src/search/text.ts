import fs from 'node:fs';
import path from 'node:path';
import type { DocumentMeta } from '../types.js';
import { extractDocumentText } from './extract.js';
import { readSearchText, writeSearchText, type SearchTextFile } from './searchTextCache.js';

// A window into a document's extracted text. Planning statements run to
// hundreds of thousands of characters, so callers read them in slices and use
// `nextOffset` to continue.
export interface DocumentTextWindow {
  text: string;
  total: number;
  offset: number;
  limit: number;
  nextOffset?: number;
}

// Returns null when the document's file is not on disk (yet), which callers must
// distinguish from a document that exists but has no extractable text.
export async function loadDocumentText(
  dir: string,
  doc: DocumentMeta,
  cache: SearchTextFile,
): Promise<{ text: string; dirty: boolean } | null> {
  const filePath = path.join(dir, doc.localFilename);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return null;
  }

  const cached = cache.documents[doc.localFilename];
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return { text: cached.text, dirty: false };
  }

  let text = '';
  try {
    text = (await extractDocumentText(filePath)) ?? '';
  } catch {
    text = '';
  }
  cache.documents[doc.localFilename] = { text, mtimeMs: stat.mtimeMs, size: stat.size };
  return { text, dirty: true };
}

// Shares the search-text cache, so a document is parsed once whether it is read
// or searched. Null when the file is not on disk.
export async function readDocumentText(
  dir: string,
  doc: DocumentMeta,
  offset: number,
  limit: number,
): Promise<DocumentTextWindow | null> {
  const cache = readSearchText(dir);
  const loaded = await loadDocumentText(dir, doc, cache);
  if (!loaded) {
    return null;
  }
  if (loaded.dirty) {
    writeSearchText(dir, cache);
  }

  const total = loaded.text.length;
  const start = Math.min(offset, total);
  const end = Math.min(start + limit, total);
  return {
    text: loaded.text.slice(start, end),
    total,
    offset: start,
    limit,
    ...(end < total ? { nextOffset: end } : {}),
  };
}
