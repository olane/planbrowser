import type { ApplicationMeta, InsightsProgress } from '../../src/types.js';

// The viewer route identifies an application by reference, which is only unique
// within one authority. Include the authority when known so two councils using
// the same reference open the right application.
export function applicationPath(reference: string, authorityId?: string): string {
  const path = `/app/${encodeURIComponent(reference)}`;
  return authorityId ? `${path}?authority=${encodeURIComponent(authorityId)}` : path;
}

export function timeAgo(dateStr: string | undefined): string {
  if (!dateStr) {
    return 'Unknown';
  }
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) {
    return 'Unknown';
  }

  const now = new Date();
  const diffInSeconds = Math.floor((now.getTime() - date.getTime()) / 1000);

  if (diffInSeconds < 30) {
    return 'Just now';
  }
  if (diffInSeconds < 60) {
    return `${diffInSeconds} seconds ago`;
  }

  const diffInMinutes = Math.floor(diffInSeconds / 60);
  if (diffInMinutes === 1) {
    return '1 minute ago';
  }
  if (diffInMinutes < 60) {
    return `${diffInMinutes} minutes ago`;
  }

  const diffInHours = Math.floor(diffInMinutes / 60);
  if (diffInHours === 1) {
    return '1 hour ago';
  }
  if (diffInHours < 24) {
    return `${diffInHours} hours ago`;
  }

  const diffInDays = Math.floor(diffInHours / 24);
  if (diffInDays === 1) {
    return 'Yesterday';
  }
  if (diffInDays < 7) {
    return `${diffInDays} days ago`;
  }

  // Fallback to a clean date format for older dates
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function statusLabel(app: { status?: string; furtherInformation?: Record<string, string> }): string {
  const status = app.status || '';
  const decision = app.furtherInformation?.['Decision'] || '';
  if (status.toLowerCase().includes('decided') && decision) {
    const d = decision.toLowerCase();
    if (d.includes('grant') || d.includes('permit') || d.includes('approv')) {
      return 'Permitted';
    }
    if (d.includes('refus')) {
      return 'Refused';
    }
  }
  return status;
}

export function progressText(progress: { message: string; current?: number; total?: number }): string {
  if (progress.total === undefined) {
    return progress.message;
  }
  return `${progress.message} (${progress.current ?? 0}/${progress.total})`;
}

// A scan processes a planned subset of the application's documents, so the
// counters are reported against that plan rather than the whole document list.
export function insightsProgressText(progress: InsightsProgress): string {
  if (progress.phase === 'finalising') {
    return 'Finishing up';
  }
  if (progress.documentsTotal === 0) {
    return 'No documents to scan';
  }
  const current = progress.currentDocument ? progress.documentsProcessed + 1 : progress.documentsProcessed;
  const index = Math.min(current, progress.documentsTotal);
  const page =
    progress.currentDocumentPages && progress.currentDocumentPages > 1
      ? ` — page ${progress.currentPage ?? 0} of ${progress.currentDocumentPages}`
      : '';
  return `Scanning ${index} of ${progress.documentsTotal} planned documents${page}`;
}

export function insightsProgressPercent(progress: InsightsProgress): number {
  if (progress.phase === 'finalising') {
    return 100;
  }
  if (progress.documentsTotal === 0) {
    return 100;
  }
  // `currentPage` is the page being rendered, so only the pages before it have
  // actually finished.
  const finishedPage = Math.max(0, (progress.currentPage ?? 1) - 1);
  const page = progress.currentDocumentPages ? finishedPage / progress.currentDocumentPages : 0;
  const completed = progress.documentsProcessed + page;
  return Math.min(100, Math.round((completed / progress.documentsTotal) * 100));
}

type StatusTone = 'red' | 'green' | 'blue';

export function statusBadgeTone(app: { status?: string; furtherInformation?: Record<string, string> }): StatusTone {
  const label = statusLabel(app).toLowerCase();
  if (label.includes('refus')) {
    return 'red';
  }
  if (label.includes('permit') || label.includes('grant')) {
    return 'green';
  }
  return 'blue';
}

export function statusBadgeClass(app: { status?: string; furtherInformation?: Record<string, string> }): string {
  const tone = statusBadgeTone(app);
  if (tone === 'red') {
    return 'bg-red-50 text-red-700 ring-red-600/10';
  }
  if (tone === 'green') {
    return 'bg-green-50 text-green-700 ring-green-600/20';
  }
  return 'bg-blue-50 text-blue-700 ring-blue-700/10';
}

// Documents are often uploaded in several numbered parts of a larger document,
// named in a few common ways:
//   "DESIGN AND ACCESS STATEMENT PART 2"        (PART / PT N)
//   "BUILDING A ELEVATIONS - SHEET 1 OF 2"      (SHEET / SH / SHT N [OF M])
//   "ARCHAEOLOGICAL DESK BASED ASSESSMENT 1 OF 2" (bare N OF M)
// A bare trailing number with no marker (a year, "PAGE 61", …) is deliberately
// NOT treated as a part, so unrelated documents are never grouped together.
const PART_SUFFIX_RE = /\b((?:PART|PT|SHEET|SH|SHT)\s+)?(\d+)(?:\s+OF\s+(\d+))?\s*$/i;

// Idox names a withdrawn/old upload by prefixing its description with
// "SUPERSEDED ". When grouping, treat it as the same document as the current
// upload: strip the prefix for matching (the row itself still shows it).
function normalizedName(description?: string): string {
  return (description || '').trim().replace(/^SUPERSEDED\s+/i, '');
}

interface PartMatch {
  label: string;
  number: number;
}

function matchPart(description?: string): PartMatch | null {
  if (!description) {
    return null;
  }
  const trimmed = description.trim();
  const m = PART_SUFFIX_RE.exec(trimmed);
  if (!m) {
    return null;
  }
  if (!m[1] && !m[3]) {
    return null;
  }
  return { label: m[0].trim(), number: Number.parseInt(m[2], 10) };
}

export function partNumber(description?: string): number | null {
  return matchPart(description)?.number ?? null;
}

// The part marker verbatim (e.g. "PART 2", "SHEET 1 OF 2", "1 OF 2") — used as
// the short row label inside a group.
export function partLabel(description?: string): string | null {
  return matchPart(description)?.label ?? null;
}

// The noun describing what a group contains, for its header pill: numbered sets
// are "parts"/"sheets", repeated plain names are "documents".
export function multipartUnit(description?: string): string {
  const label = partLabel(description);
  if (!label) {
    return 'document';
  }
  return /\bsheet\b/i.test(label) ? 'sheet' : 'part';
}

// The parent title with the trailing part marker stripped (and any leading
// "SUPERSEDED " removed), or null when the description isn't a numbered part.
export function multipartBase(description?: string): string | null {
  if (!description) {
    return null;
  }
  const name = normalizedName(description);
  if (!name) {
    return null;
  }
  const m = PART_SUFFIX_RE.exec(name);
  if (!m) {
    return null;
  }
  if (!m[1] && !m[3]) {
    return null;
  }
  return name.slice(0, m.index).replaceAll(/[\s\-–—:;,.]+$/g, '');
}

// The grouping identity of a document. For numbered parts it is the shared base
// title ("DESIGN AND ACCESS STATEMENT PART 1".."PART 4" -> "DESIGN AND ACCESS
// STATEMENT"); for anything else it is the whole (SUPERSEDED-stripped) name, so
// a document that appears many times under the same name (e.g. "135 OXFORD
// ROAD") or superseded copies of a current document group together too.
function groupName(description?: string): { title: string; key: string } | null {
  if (!description) {
    return null;
  }
  const name = normalizedName(description);
  if (!name) {
    return null;
  }
  const base = multipartBase(name);
  if (base) {
    return { title: base, key: base.toLowerCase() };
  }
  return { title: name, key: name.toLowerCase() };
}

interface DocumentGroup<T> {
  kind: 'group';
  title: string;
  parts: T[];
}

interface DocumentSolo<T> {
  kind: 'doc';
  doc: T;
}

export type DocumentListEntry<T> = DocumentGroup<T> | DocumentSolo<T>;

// Re-orders a list of documents into entries, collapsing related documents
// under a single group header:
//   - numbered parts sharing a base title ("DESIGN AND ACCESS STATEMENT PART 1".."PART 4");
//   - sheets sharing a title ("…- SHEET 1 OF 2"/"SHEET 2 OF 2");
//   - documents sharing the same name ("135 OXFORD ROAD" appearing 6 times);
//   - superseded copies grouped with their current version.
// Only names appearing more than once become groups, so a lone "…PART 1" or a
// unique "ECOLOGY" with no siblings stays a plain row.
export function groupDocuments<T extends { description?: string }>(docs: T[]): DocumentListEntry<T>[] {
  const names = docs.map((d) => groupName(d.description));
  const counts = new Map<string, number>();
  names.forEach((n) => {
    if (n) {
      counts.set(n.key, (counts.get(n.key) || 0) + 1);
    }
  });

  const entries: DocumentListEntry<T>[] = [];
  const openGroups = new Map<string, DocumentGroup<T>>();
  docs.forEach((d, i) => {
    const n = names[i];
    if (n && (counts.get(n.key) || 0) >= 2) {
      let group = openGroups.get(n.key);
      if (!group) {
        group = { kind: 'group', title: n.title, parts: [] };
        openGroups.set(n.key, group);
        entries.push(group);
      }
      group.parts.push(d);
    } else {
      entries.push({ kind: 'doc', doc: d });
    }
  });

  // Order numbered members numerically (PART 2 before PART 10) with a stable
  // tie-break so same-numbered duplicates keep their original (date) order.
  entries.forEach((entry) => {
    if (entry.kind !== 'group') {
      return;
    }
    entry.parts = entry.parts
      .map((doc, index) => ({ doc, index, n: partNumber(doc.description) ?? Infinity }))
      .sort((a, b) => a.n - b.n || a.index - b.index)
      .map((x) => x.doc);
  });

  return entries;
}

// Collapses applications into groups connected by the portal's Related Cases
// links, treating a link in either direction as an edge. A chain (condition
// discharge → reserved matters → outline) becomes one group, which is the point:
// the family stays together on the page. Input order is preserved both between
// groups and inside them, so the caller's starred-first ordering still decides
// what leads.
export function groupRelatedApplications(apps: ApplicationMeta[]): ApplicationMeta[][] {
  const indicesByReference = new Map<string, number[]>();
  apps.forEach((app, index) => {
    const key = app.reference.toUpperCase();
    const indices = indicesByReference.get(key);
    if (indices) {
      indices.push(index);
    } else {
      indicesByReference.set(key, [index]);
    }
  });

  // References are only unique within one portal, and the related link never
  // crosses portals. An application with no recorded authority (legacy layout)
  // is matched to any authority rather than dropped.
  const sameAuthority = (a: ApplicationMeta, b: ApplicationMeta) =>
    !a.authorityId || !b.authorityId || a.authorityId === b.authorityId;

  const parent = apps.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) {
      root = parent[root];
    }
    let node = index;
    while (parent[node] !== root) {
      const next = parent[node];
      parent[node] = root;
      node = next;
    }
    return root;
  };
  const union = (a: number, b: number) => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) {
      parent[rootB] = rootA;
    }
  };

  apps.forEach((app, index) => {
    for (const related of app.relatedApplications ?? []) {
      for (const relatedIndex of indicesByReference.get(related.reference.toUpperCase()) ?? []) {
        const candidate = apps[relatedIndex];
        if (candidate && sameAuthority(app, candidate)) {
          union(index, relatedIndex);
        }
      }
    }
  });

  const groups = new Map<number, ApplicationMeta[]>();
  apps.forEach((app, index) => {
    const root = find(index);
    const group = groups.get(root);
    if (group) {
      group.push(app);
    } else {
      groups.set(root, [app]);
    }
  });
  return [...groups.values()];
}

interface HighlightSegment {
  text: string;
  match: boolean;
}

// Splits `text` into segments, marking the (case-insensitive) occurrences of
// `query` so the caller can render them with a highlight without v-html. Returns
// a single non-matching segment when the query is blank or absent.
export function highlightSegments(text: string, query: string): HighlightSegment[] {
  const needle = query.trim().toLowerCase();
  if (!needle || !text) {
    return [{ text, match: false }];
  }

  const lower = text.toLowerCase();
  const segments: HighlightSegment[] = [];
  let pos = 0;
  let idx = lower.indexOf(needle);
  while (idx !== -1) {
    if (idx > pos) {
      segments.push({ text: text.slice(pos, idx), match: false });
    }
    segments.push({ text: text.slice(idx, idx + needle.length), match: true });
    pos = idx + needle.length;
    idx = lower.indexOf(needle, pos);
  }
  if (pos < text.length) {
    segments.push({ text: text.slice(pos), match: false });
  }
  return segments.length ? segments : [{ text, match: false }];
}

// Stored filenames are "<date> - <type> - <description>.pdf"; strip everything
// but the description, e.g. "13 Jan 2026 - Drawings - PROPOSED SITE PLAN.pdf"
// -> "PROPOSED SITE PLAN".
export function shortDocumentName(name: string): string {
  return name.replace(/\.pdf$/i, '').replace(/^\d{1,2}\s+\w{3}\s+\d{4}\s*-\s*[^-]+-\s*/, '');
}

const KEY_DOC_KEYWORDS = [
  'design and access',
  'design code',
  'planning statement',
  'heritage statement',
  'decision notice',
  'officer report',
  'delegated report',
  'committee report',
  'appeal decision',
];

export function isKeyDocument(doc: { documentType?: string; description?: string; localFilename?: string }): boolean {
  // Match on the document type, its description (the name shown in the list)
  // and the stored filename, so documents that are only recognisable from
  // their name (e.g. "DESIGN & ACCESS STATEMENT PART 2" uploaded under a
  // generic type) still surface in Key Documents.
  const haystack = [doc.documentType, doc.description, doc.localFilename]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .replaceAll('&amp;', 'and')
    .replaceAll('&', 'and');
  return KEY_DOC_KEYWORDS.some((keyword) => haystack.includes(keyword));
}
