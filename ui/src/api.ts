import type {
  ApplicationMeta,
  PlanItResponse,
  Comment,
  QueueItem,
  InsightsQueueItem,
  SearchFilters,
  ApplicationFlags,
  ActivityEvent,
  DocumentFlags,
  DocumentSearchHit,
  SavedSearch,
  PlanItRecord,
  SortSpec,
  ApplicationInsights,
  InsightLabel,
  InsightsProgress,
  KeyDocument,
} from '../../src/types.js';
import type { SyncScope } from '../../src/decision.js';
import { DEFAULT_AUTHORITY_ID } from '../../src/authorities.js';
import { documentPath, safeReference } from '../../src/refs.js';

// Downloads are namespaced under downloads/<authorityId>/. Older metadata without an
// authorityId was migrated into the cambridge directory, hence the fallback.
export function docUrlPrefix(authorityId?: string): string {
  return `${authorityId || DEFAULT_AUTHORITY_ID}/`;
}

export function documentUrl(reference: string, authorityId: string | undefined, filename: string): string {
  return documentPath(authorityId, reference, filename);
}

// A document URL that opens the browser's PDF viewer at a given 1-based page.
export function documentPageUrl(
  reference: string,
  authorityId: string | undefined,
  filename: string,
  page: number,
): string {
  return `${documentUrl(reference, authorityId, filename)}#page=${page}`;
}

export async function fetchApplications(): Promise<ApplicationMeta[]> {
  const res = await fetch('/api/applications');
  if (!res.ok) {
    throw new Error('Failed to fetch applications');
  }
  return res.json();
}

export async function fetchApplication(reference: string, authorityId?: string): Promise<ApplicationMeta> {
  const query = authorityId ? `?authority=${encodeURIComponent(authorityId)}` : '';
  const res = await fetch(`/api/applications/${encodeURIComponent(reference)}${query}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to load application');
  }
  return res.json();
}

// The server ranks key documents so the viewer, MCP tools and CLI share one
// shortlist. The viewer keeps a local fallback for when the endpoint is
// unavailable, such as during a download or in a standalone UI build.
export async function fetchKeyDocuments(reference: string, authorityId?: string): Promise<KeyDocument[]> {
  const query = authorityId ? `?authority=${encodeURIComponent(authorityId)}` : '';
  const res = await fetch(`/api/applications/${encodeURIComponent(reference)}/key-documents${query}`);
  if (!res.ok) {
    throw new Error('Failed to load key documents');
  }
  const data = (await res.json()) as { documents?: KeyDocument[] };
  return data.documents ?? [];
}

export async function searchPlanIt(
  postcode: string,
  radius: number,
  filters: SearchFilters = {},
  sort?: SortSpec,
): Promise<PlanItResponse> {
  const params = new URLSearchParams({ postcode, radius: String(radius) });
  for (const [key, value] of Object.entries(filters)) {
    if (value) {
      params.set(key, value);
    }
  }
  if (sort) {
    params.set('sort', sort.field);
    params.set('order', sort.order);
  }
  const res = await fetch(`/api/search?${params.toString()}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to search PlanIt');
  }
  return res.json();
}

export async function geocodePostcode(postcode: string): Promise<{ lat: number; lon: number } | null> {
  const params = new URLSearchParams({ postcode });
  const res = await fetch(`/api/geocode?${params.toString()}`);
  if (!res.ok) {
    return null;
  }
  const data = await res.json();
  return data.location ?? null;
}

export async function downloadApplication(reference: string, authority?: string): Promise<void> {
  const res = await fetch('/api/download', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reference, authority }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to download application');
  }
}

export async function fetchComments(reference: string, authorityId?: string): Promise<Comment[]> {
  const res = await fetch(
    `/api/documents/${docUrlPrefix(authorityId)}${encodeURIComponent(safeReference(reference))}/comments.json`,
  );
  if (!res.ok) {
    throw new Error('Failed to load comments');
  }
  return res.json();
}

export async function searchDocuments(
  reference: string,
  query: string,
  authorityId?: string,
): Promise<DocumentSearchHit[]> {
  const params = new URLSearchParams({ q: query });
  if (authorityId) {
    params.set('authority', authorityId);
  }
  const res = await fetch(`/api/applications/${encodeURIComponent(reference)}/documents/search?${params.toString()}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to search documents');
  }
  const data = await res.json();
  return data.hits ?? [];
}

export async function fetchQueue(): Promise<QueueItem[]> {
  const res = await fetch('/api/queue');
  if (!res.ok) {
    throw new Error('Failed to fetch queue');
  }
  return res.json();
}

export async function clearQueue(): Promise<void> {
  const res = await fetch('/api/queue/clear', { method: 'POST' });
  if (!res.ok) {
    throw new Error('Failed to clear queue');
  }
}

export async function retryQueueItem(id: string): Promise<void> {
  const res = await fetch(`/api/queue/${encodeURIComponent(id)}/retry`, { method: 'POST' });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to retry download');
  }
}

export async function cancelQueueItem(id: string): Promise<void> {
  const res = await fetch(`/api/queue/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to cancel download');
  }
}

export async function requeueQueueItem(id: string): Promise<void> {
  const res = await fetch(`/api/queue/${encodeURIComponent(id)}/requeue`, { method: 'POST' });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to re-queue download');
  }
}

export async function fetchInsightsQueue(): Promise<InsightsQueueItem[]> {
  const res = await fetch('/api/insights/queue');
  if (!res.ok) {
    throw new Error('Failed to fetch insights queue');
  }
  return res.json();
}

export async function clearInsightsQueue(): Promise<void> {
  const res = await fetch('/api/insights/queue/clear', { method: 'POST' });
  if (!res.ok) {
    throw new Error('Failed to clear insights queue');
  }
}

export async function retryInsightsQueueItem(id: string): Promise<void> {
  const res = await fetch(`/api/insights/queue/${encodeURIComponent(id)}/retry`, { method: 'POST' });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to retry insights scan');
  }
}

export async function cancelInsightsQueueItem(id: string): Promise<void> {
  const res = await fetch(`/api/insights/queue/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to cancel insights scan');
  }
}

export async function requeueInsightsQueueItem(id: string): Promise<void> {
  const res = await fetch(`/api/insights/queue/${encodeURIComponent(id)}/requeue`, { method: 'POST' });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to re-queue insights scan');
  }
}

export async function setApplicationFlags(
  reference: string,
  flags: Partial<ApplicationFlags>,
  authority?: string,
): Promise<ApplicationFlags> {
  const res = await fetch(`/api/applications/${encodeURIComponent(reference)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ authority, ...flags }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to update application');
  }
  const data = await res.json();
  return data.flags;
}

export async function fetchFeed(): Promise<ActivityEvent[]> {
  const res = await fetch('/api/feed');
  if (!res.ok) {
    throw new Error('Failed to fetch activity feed');
  }
  return res.json();
}

export async function syncApplications(scope: SyncScope): Promise<{ queued: number }> {
  const res = await fetch('/api/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(scope),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to sync applications');
  }
  return res.json();
}

export async function setDocumentFlags(
  reference: string,
  filename: string,
  flags: Partial<DocumentFlags>,
  authority?: string,
): Promise<DocumentFlags> {
  const res = await fetch('/api/documents', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reference, filename, authority, ...flags }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to update document');
  }
  const data = await res.json();
  return data.flags;
}

export async function fetchSavedSearches(): Promise<SavedSearch[]> {
  const res = await fetch('/api/saved-searches');
  if (!res.ok) {
    throw new Error('Failed to fetch saved searches');
  }
  return res.json();
}

export async function saveSavedSearch(input: {
  postcode: string;
  radius: number;
  filters: SearchFilters;
  sort?: SortSpec;
}): Promise<SavedSearch> {
  const res = await fetch('/api/saved-searches', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to save search');
  }
  return res.json();
}

export async function deleteSavedSearch(id: string): Promise<void> {
  const res = await fetch(`/api/saved-searches/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!res.ok) {
    throw new Error('Failed to delete saved search');
  }
}

export async function runSavedSearch(
  id: string,
): Promise<{ records: PlanItRecord[]; previousReferences: string[]; total?: number }> {
  const res = await fetch(`/api/saved-searches/${encodeURIComponent(id)}/run`, { method: 'POST' });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to run saved search');
  }
  return res.json();
}

type InsightsStatus = 'none' | 'running' | 'ready' | 'error';

interface InsightsResponse {
  status: InsightsStatus;
  insights?: ApplicationInsights;
  progress?: InsightsProgress;
  error?: string;
  // The carried result predates the documents on disk; a refresh may be running.
  stale?: boolean;
}

export async function fetchInsights(reference: string, authorityId?: string): Promise<InsightsResponse> {
  const params = new URLSearchParams();
  if (authorityId) {
    params.set('authority', authorityId);
  }
  const qs = params.toString();
  const res = await fetch(`/api/applications/${encodeURIComponent(reference)}/insights${qs ? `?${qs}` : ''}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to load insights');
  }
  return res.json();
}

export async function startInsights(reference: string, authorityId?: string, deep = false): Promise<InsightsResponse> {
  const res = await fetch(`/api/applications/${encodeURIComponent(reference)}/insights`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ authority: authorityId, deep }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to generate insights');
  }
  return res.json();
}

export function insightImageUrl(reference: string, authorityId: string | undefined, imageFile: string): string {
  const params = authorityId ? `?authority=${encodeURIComponent(authorityId)}` : '';
  return `/api/applications/${encodeURIComponent(reference)}/insights/images/${encodeURIComponent(imageFile)}${params}`;
}

// Review labels (the endpoint 404s unless review is enabled on the server).
export async function fetchInsightLabels(reference: string, authorityId?: string): Promise<InsightLabel[]> {
  const params = new URLSearchParams();
  if (authorityId) {
    params.set('authority', authorityId);
  }
  const qs = params.toString();
  const res = await fetch(`/api/applications/${encodeURIComponent(reference)}/insights/labels${qs ? `?${qs}` : ''}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to load labels');
  }
  const data = await res.json();
  return data.labels ?? [];
}

export async function saveInsightLabels(
  reference: string,
  labels: InsightLabel[],
  authorityId?: string,
): Promise<InsightLabel[]> {
  const res = await fetch(`/api/applications/${encodeURIComponent(reference)}/insights/labels`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ authority: authorityId, labels }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to save labels');
  }
  const data = await res.json();
  return data.labels ?? [];
}

export async function removeInsightLabels(
  reference: string,
  pages: { file: string; page: number }[],
  authorityId?: string,
): Promise<InsightLabel[]> {
  const res = await fetch(`/api/applications/${encodeURIComponent(reference)}/insights/labels`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ authority: authorityId, remove: pages }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to remove labels');
  }
  const data = await res.json();
  return data.labels ?? [];
}

// Every review verdict collected so far, as a JSON download in the shape
// `npm run insights:labels` consumes.
export function reviewsDownloadUrl(): string {
  return '/api/insights/reviews';
}

// A page thumbnail for the review tool, re-rendered on demand if its asset was
// pruned (rejected pages are not kept in the gallery).
export function reviewImageUrl(reference: string, authorityId: string | undefined, file: string, page: number): string {
  const params = new URLSearchParams({ file, page: String(page) });
  if (authorityId) {
    params.set('authority', authorityId);
  }
  return `/api/applications/${encodeURIComponent(reference)}/insights/review/image?${params.toString()}`;
}
