import { DEFAULT_AUTHORITY_ID } from './authorities.js';

// Planning references contain slashes (e.g. "24/00123/FUL"), which cannot be
// used directly in directory names or URL path segments. This single helper
// normalises them everywhere they need to become a filesystem-safe identifier.
export function safeReference(reference: string): string {
  return reference.replaceAll('/', '-');
}

// The path a downloaded document is served from by the static /api/documents
// route. Shared by the UI and the MCP server so a document link is built the
// same way in both.
export function documentPath(authorityId: string | undefined, reference: string, filename: string): string {
  return `/api/documents/${authorityId || DEFAULT_AUTHORITY_ID}/${encodeURIComponent(safeReference(reference))}/${encodeURIComponent(filename)}`;
}
