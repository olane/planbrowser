import fs from 'node:fs';
import path from 'node:path';
import type { ApplicationMeta, DocumentSearchHit, DocumentSnippet } from '../types.js';
import { resolveApplicationMeta } from '../storage.js';
import { readSearchText, writeSearchText, type SearchTextFile } from './searchTextCache.js';
import { loadDocumentText } from './text.js';
import { matchDrawingNumber } from './drawings.js';

// Characters of context kept on either side of a match for the snippet.
const SNIPPET_CONTEXT = 60;

function snippetAt(text: string, index: number, length: number): DocumentSnippet {
  return {
    before: text.slice(Math.max(0, index - SNIPPET_CONTEXT), index),
    match: text.slice(index, index + length),
    after: text.slice(index + length, index + length + SNIPPET_CONTEXT + 40),
  };
}

// A document's searchable state, after text extraction has run over the whole
// application. `extraction` tells a caller how much of the pack actually had
// readable text, so an empty result is distinguishable from an unreadable one.
export interface DocumentExtraction {
  documents: number;
  withText: number;
  withoutText: number;
}

export interface DocumentSearchResult {
  hits: DocumentSearchHit[];
  extraction: DocumentExtraction;
}

interface LoadedApplication {
  meta: ApplicationMeta;
  dir: string;
  cache: SearchTextFile;
  extraction: DocumentExtraction;
}

// Progress while text is being extracted, so a long first pass can be reported
// instead of blocking silently.
export type ExtractionProgress = (progress: { done: number; total: number; current: string }) => void;

// Ensure every document of an application has cached text, then return the
// cache. Extraction is a one-time cost per file: a cached entry is only trusted
// while the file's mtime/size is unchanged, so replaced files are re-extracted.
// Files not on disk yet (e.g. a download still in progress) are skipped and
// picked up by a later pass once they land.
async function loadApplicationText(
  reference: string,
  authorityId: string | undefined,
  onProgress?: ExtractionProgress,
): Promise<LoadedApplication | null> {
  const resolved = resolveApplicationMeta(reference, authorityId);
  if (!resolved) {
    return null;
  }

  const { meta, dir } = resolved;
  const documents = meta.documents || [];
  const cache = readSearchText(dir);
  let dirty = false;
  let withText = 0;

  for (const [index, doc] of documents.entries()) {
    onProgress?.({ done: index, total: documents.length, current: doc.localFilename });
    const loaded = await loadDocumentText(dir, doc, cache);
    if (loaded?.dirty) {
      dirty = true;
    }
    if (loaded?.text) {
      withText++;
    }
  }
  onProgress?.({ done: documents.length, total: documents.length, current: '' });

  if (dirty) {
    writeSearchText(dir, cache);
  }

  return {
    meta,
    dir,
    cache,
    extraction: { documents: documents.length, withText, withoutText: documents.length - withText },
  };
}

// Extract (and cache) the text of every document of an application, so a later
// search is instant. Returns null for an unknown application.
export async function indexApplicationDocuments(
  reference: string,
  authorityId: string | undefined,
  onProgress?: ExtractionProgress,
): Promise<DocumentExtraction | null> {
  const loaded = await loadApplicationText(reference, authorityId, onProgress);
  return loaded?.extraction ?? null;
}

// What the text cache already holds, without extracting anything. Lets a status
// call say how much of a pack is searchable before an index pass has run. An
// entry only counts while it still matches the file on disk, exactly as
// `loadDocumentText` decides whether a file needs extracting.
export function readExtractionState(reference: string, authorityId: string | undefined): DocumentExtraction | null {
  const resolved = resolveApplicationMeta(reference, authorityId);
  if (!resolved) {
    return null;
  }
  const cache = readSearchText(resolved.dir);
  const documents = resolved.meta.documents ?? [];
  const withText = documents.filter((doc) => {
    const entry = cache.documents[doc.localFilename];
    if (!entry?.text) {
      return false;
    }
    try {
      const stat = fs.statSync(path.join(resolved.dir, doc.localFilename));
      return entry.mtimeMs === stat.mtimeMs && entry.size === stat.size;
    } catch {
      return false;
    }
  }).length;
  return { documents: documents.length, withText, withoutText: documents.length - withText };
}

function countOccurrences(haystack: string, needle: string, from: number): number {
  let count = 0;
  for (let at = from; at !== -1; at = haystack.indexOf(needle, at + needle.length)) {
    count++;
  }
  return count;
}

// A stored filename is "<date> - <type> - <description>.<ext>", so matching the
// whole thing makes the date and the type match every document filed that day or
// under that type. Only the description part names this document.
function filenameTitle(filename: string): string {
  const stem = filename.replace(/\.[a-z0-9]{1,8}$/i, '');
  const parts = stem.split(' - ');
  return parts.length >= 3 ? parts.slice(2).join(' - ') : stem;
}

// Searches a single application's documents by content. Results are ranked by
// how often the query appears, and each hit carries the character offset of its
// snippet so a reader can continue there. A document that does not contain the
// literal text is also tried as a drawing number, so a citation like
// "KMC 23006/002" can resolve to the sheet whose title block reads "23006/002".
export async function searchApplicationDocuments(
  reference: string,
  authorityId: string | undefined,
  query: string,
): Promise<DocumentSearchResult | null> {
  const q = query.trim();
  const loaded = await loadApplicationText(reference, authorityId);
  if (!loaded) {
    return null;
  }
  const { meta, cache, extraction } = loaded;
  if (!q) {
    return { hits: [], extraction };
  }

  const needle = q.toLowerCase();
  const ranked: { hit: DocumentSearchHit; matches: number; inText: boolean }[] = [];

  // Only documents the application still lists, so a cache entry left behind by
  // a replaced or removed file cannot produce a hit that 404s when followed.
  for (const doc of meta.documents ?? []) {
    const filename = doc.localFilename;
    const text = cache.documents[filename]?.text;
    const details = {
      filename,
      documentType: doc.documentType,
      description: doc.description,
      datePublished: doc.datePublished,
    };
    const haystack = (text ?? '').toLowerCase();
    const index = haystack.indexOf(needle);
    if (index >= 0 && text) {
      const matches = countOccurrences(haystack, needle, index);
      ranked.push({
        matches,
        inText: true,
        hit: { ...details, snippet: snippetAt(text, index, q.length), offset: index, matches },
      });
      continue;
    }

    const drawing = text ? matchDrawingNumber(text, q) : null;
    if (drawing && text) {
      ranked.push({
        matches: 1,
        inText: true,
        hit: {
          ...details,
          snippet: snippetAt(text, drawing.offset, drawing.raw.length),
          offset: drawing.offset,
          matches: 1,
          drawingNumber: drawing.raw,
        },
      });
      continue;
    }

    // A drawing sheet often does not name the site it serves, and a scanned
    // sheet has no text at all, but the portal's description and the filename
    // built from it carry the drawing number and title. Match those too, so a
    // sheet is findable by the words the council filed it under.
    const fields: Array<[NonNullable<DocumentSearchHit['matchedIn']>, string]> = [
      ['description', doc.description],
      ['filename', filenameTitle(filename)],
    ];
    for (const [field, value] of fields) {
      const at = value.toLowerCase().indexOf(needle);
      if (at >= 0) {
        ranked.push({
          matches: 1,
          inText: false,
          hit: {
            ...details,
            snippet: snippetAt(value, at, q.length),
            offset: at,
            matches: 1,
            matchedIn: field,
          },
        });
        break;
      }
    }
  }

  // A title match is weaker evidence than the words being in the document, so
  // content hits come first however many times each matched.
  ranked.sort(
    (a, b) =>
      Number(b.inText) - Number(a.inText) || b.matches - a.matches || a.hit.filename.localeCompare(b.hit.filename),
  );
  return { hits: ranked.map((r) => r.hit), extraction };
}
