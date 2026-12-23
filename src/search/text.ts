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
  // Set when the caller asked for a query: where it occurs in the document
  // (absolute character offset), or null when the document does not contain it.
  match?: { offset: number; length: number } | null;
}

// Characters of context before a query match, so a window opened at a hit does
// not start mid-sentence.
const MATCH_CONTEXT = 200;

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
// or searched. Null when the file is not on disk. With a query, the window opens
// just before the first occurrence instead of at `offset`, and `match` reports
// where it was found.
export async function readDocumentText(
  dir: string,
  doc: DocumentMeta,
  offset: number,
  limit: number,
  query?: string,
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
  const needle = query?.trim();
  if (needle) {
    const index = loaded.text.toLowerCase().indexOf(needle.toLowerCase());
    if (index < 0) {
      return { text: '', total, offset: 0, limit, match: null };
    }
    // Keep the match inside the window even when the caller asks for a short one.
    const context = Math.min(MATCH_CONTEXT, Math.floor(limit / 4));
    const start = Math.max(0, index - context);
    const end = Math.min(start + limit, total);
    return {
      text: loaded.text.slice(start, end),
      total,
      offset: start,
      limit,
      match: { offset: index, length: needle.length },
      ...(end < total ? { nextOffset: end } : {}),
    };
  }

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
