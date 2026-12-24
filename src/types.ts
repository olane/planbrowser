export interface DocumentMeta {
  localFilename: string;
  datePublished: string;
  documentType: string;
  description: string;
  // Idox's per-document id, scraped from the row's file URL / bulk-zip member
  // (e.g. ".../files/<hash>/pdf/<REF>-<NAME>-7414943.pdf" -> "7414943"). This is
  // the real identity of a document: two rows with the same id are the same file,
  // while two rows that merely render the same date/type/description may still be
  // genuinely different documents. Recorded so re-scrapes can match by id rather
  // than by the generated local filename.
  docId?: string;
  starred?: boolean;
  note?: string;
}

export interface DocumentFlags {
  starred: boolean;
  note: string;
  starredAt?: string;
  noteUpdatedAt?: string;
}

interface AuthorityMapConfig {
  wfsUrl: string;
  layers: string[];
  refField: string;
}

export interface AuthorityConfig {
  id: string;
  name: string;
  aliases?: string[];
  baseUrl: string;
  map?: AuthorityMapConfig;
}

// Where an application's location came from. 'wfs' is exact site geometry
// scraped from an authority's map server; 'postcode' is a centroid resolved from
// the address postcode, so it is approximate (street/sector level at best).
type LocationSource = 'wfs' | 'postcode';

// A polygon ring in WGS84 as [lon, lat] pairs. The first ring of a polygon is its
// exterior boundary; any following rings are holes.
type LocationRing = Array<[number, number]>;
export type LocationPolygon = LocationRing[];

export interface ApplicationLocation {
  center: { lat: number; lon: number };
  bbox: { minLon: number; minLat: number; maxLon: number; maxLat: number };
  // Real site boundaries, present only when the authority's WFS returned polygon
  // geometry. Point-only locations (and postcode centroids) omit this.
  polygons?: LocationPolygon[];
  source?: LocationSource;
}

// Another planning application the portal's Related Cases tab links to. The
// portal exposes no relation type: the link is often to the parent (a condition
// discharge lists its reserved-matters application, a reserved matters lists its
// outline, an NMA lists the permission it amends), but it can also be an earlier
// application for the same proposal (24/01129/HFUL lists 21/02287/HFUL). Store
// the link as given rather than asserting a direction.
export interface RelatedApplication {
  reference: string;
  description: string;
  status: string;
  // Canonical applicationDetails.do?activeTab=summary&keyVal=… page, which
  // works from a cold browser (the portal's own link carries session-only
  // previousCase* parameters).
  portalUrl: string;
}

export interface ApplicationMeta {
  reference: string;
  authorityId?: string;
  address: string;
  description: string;
  status: string;
  dates: Record<string, string>;
  documents: DocumentMeta[];
  hasComments: boolean;
  scrapedAt: string;
  portalUrl?: string;
  relatedApplications?: RelatedApplication[];
  furtherInformation?: Record<string, string>;
  importantDates?: Record<string, string>;
  location?: ApplicationLocation;
  starred?: boolean;
  archived?: boolean;
  // User-defined title shown instead of the reference across the UI.
  customName?: string;
}

// A portal document list read without downloading any files, so an application's
// pack can be inspected (and skipped) before paying for the download.
export interface ApplicationInventory {
  reference: string;
  authorityId: string;
  address: string;
  description: string;
  status: string;
  dates: Record<string, string>;
  portalUrl?: string;
  listedAt: string;
  documents: DocumentMeta[];
}

export interface ApplicationFlags {
  starred: boolean;
  archived: boolean;
  starredAt?: string;
  archivedAt?: string;
  customName?: string;
}

export interface ChangeEntry {
  field: string;
  before?: string;
  after?: string;
}

export interface ActivityEvent {
  id: string;
  reference: string;
  authorityId: string;
  message: string;
  changes: ChangeEntry[];
  newDocuments?: DocumentMeta[];
  happenedAt: string;
  // The application metadata at the time the feed was read, attached by the
  // API so the UI can render the event alongside a full application card.
  // Null when the application is no longer downloaded.
  application?: ApplicationMeta | null;
}
export interface Comment {
  address: string;
  stance: string;
  date: string;
  text: string;
  expanded?: boolean;
}

// The matched context returned by a document content search, split so the UI
// can render the matching term with a highlight without resorting to v-html.
export interface DocumentSnippet {
  before: string;
  match: string;
  after: string;
}

export interface DocumentSearchHit {
  filename: string;
  documentType: string;
  description: string;
  datePublished: string;
  snippet: DocumentSnippet;
  // Character offset of the snippet's match: in the document's extracted text,
  // or in the field named by `matchedIn` when the hit is a title match.
  offset: number;
  matches: number;
  // Set when the hit came from a drawing number rather than the literal query
  // (e.g. a citation of "KMC 23006/002" matching a sheet titled "23006/002").
  drawingNumber?: string;
  // Set when the query matched the document's filename or description rather
  // than its text, so a caller can tell a title match from a content one.
  matchedIn?: 'filename' | 'description';
}

export const SEARCH_FILTER_KEYS = [
  'search',
  'developer',
  'app_type',
  'app_state',
  'app_size',
  'recent',
  'start_date',
  'end_date',
  'changed',
  'changed_start',
  'changed_end',
  'decided',
  'decided_start',
  'decided_end',
  'different',
  'different_start',
  'different_end',
] as const;

type SearchFilterKey = (typeof SEARCH_FILTER_KEYS)[number];

export type SearchFilters = Partial<Record<SearchFilterKey, string>>;

// Fields the PlanIt API can sort search results on. `distance` is only
// populated for proximity searches (postcode/radius), which is the only kind
// planbrowser runs, so it is a safe option here.
export const SORT_FIELDS = [
  'start_date',
  'decided_date',
  'last_changed',
  'last_different',
  'distance',
  'address',
  'postcode',
  'app_type',
  'app_state',
] as const;

export type SortField = (typeof SORT_FIELDS)[number];
export type SortOrder = 'asc' | 'desc';

export interface SortSpec {
  field: SortField;
  order: SortOrder;
}

export interface PlanItRecord {
  uid: string;
  name: string;
  address?: string;
  app_state: string;
  description: string;
  url: string;
  location_x?: number;
  location_y?: number;
  location?: { type: string; coordinates: [number, number] };
  [key: string]: any;
}

export interface PlanItResponse {
  records: PlanItRecord[];
  total?: number;
  from?: number;
  to?: number;
  [key: string]: any;
}

export interface KeyDocumentAlternative {
  filename: string;
  description: string;
  datePublished: string;
  superseded: boolean;
}

// A row in the viewer's Key Documents ranking. `alternatives` holds the
// revisions and other parts collapsed into this row, so the list stays a
// shortlist while every copy remains reachable.
export interface KeyDocument {
  filename: string;
  documentType: string;
  description: string;
  datePublished: string;
  score: number;
  reason: string;
  alternatives: KeyDocumentAlternative[];
}

export interface KeyDocumentLink extends KeyDocumentAlternative {
  url: string;
}

export interface EnhancedDocument extends DocumentMeta {
  url: string;
  isSuperseded: boolean;
  supersededBy: EnhancedDocument | null;
  replaces: EnhancedDocument[];
  // Set only on rows the Key Documents ranking supplies.
  keyReason?: string;
  keyAlternatives?: KeyDocumentLink[];
}

export interface QueueItem {
  id: string;
  reference: string;
  authorityId: string;
  status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'cancelled';
  // Reads the portal's document table without downloading any files, so an
  // application can be inspected before paying for its whole pack.
  listOnly?: boolean;
  error?: string;
  enqueuedAt: string;
  startedAt?: string;
  completedAt?: string;
  cancelledAt?: string;
  progress?: {
    message: string;
    current?: number;
    total?: number;
  };
}

export interface SavedSearch {
  id: string;
  postcode: string;
  radius: number;
  filters: SearchFilters;
  sort?: SortSpec;
  createdAt: string;
  // When the saved search was last re-run, and the set of application
  // references returned by that run. Used to highlight results that are new
  // since the previous run.
  lastRunAt?: string;
  lastReferences?: string[];
}

// --- Application insights -------------------------------------------------
// Automatically-derived summary and the most relevant images/plans/renders
// for an application. Produced by a strategy (see src/insights/) and cached
// on disk next to metadata.json as insights.json.

export type InsightImageKind = 'render' | 'plan' | 'elevation' | 'section' | 'map' | 'photo' | 'other';

export interface InsightImage {
  // Content hash of the stored thumbnail; also the asset's filename stem.
  id: string;
  kind: InsightImageKind;
  label: string;
  localFilename: string;
  page: number;
  imageFile: string;
  width: number;
  height: number;
  score: number;
  // Difference hash of the page, for collapsing near-duplicate images.
  phash?: string;
  // Why the classifier chose this kind (debug; shown in the contact sheet).
  reason?: string;
}

// A page-level verdict made in the review UI (docs/insights.md). The eval's
// ground truth stores these; `kind` and `rank` are only meaningful for a good
// verdict. `rank` is the reviewer's priority for a page that should be shown:
// `high` should lead the gallery, `low` is shown but deprioritised, and absent
// means no opinion.
export interface InsightLabel {
  file: string;
  page: number;
  verdict: 'good' | 'bad';
  kind?: InsightImageKind;
  rank?: InsightRank;
}

export type InsightRank = 'high' | 'low';

// One interpreted page, accepted or rejected, with the classifier's reason. The
// review UI uses these to surface pages the heuristic dropped (false negatives).
export interface InsightPage {
  localFilename: string;
  page: number;
  kind: InsightImageKind;
  score: number;
  reason: string;
  // Content hash of the page's thumbnail at generation time; the asset may since
  // have been pruned, in which case the review endpoint re-renders it on demand.
  imageFile: string;
}

// Where a metric's figure was read, so a reader can check it. Absent when the
// figure came from the application description, which the viewer already shows.
export interface InsightMetricSource {
  filename: string;
  // 1-based page within the source document.
  page: number;
}

export interface InsightMetric {
  // The figure as stated, keeping its qualifier ("up to 1,000", "1,000–1,200").
  value: string;
  source?: InsightMetricSource;
}

export interface InsightSummary {
  headline: string;
  points: string[];
  metrics: Record<string, InsightMetric>;
}

export interface InsightCommentTally {
  support: number;
  object: number;
  neutral: number;
  total: number;
}

interface InsightKindSummary {
  kind: InsightImageKind;
  // How many images of this kind were kept in `images`.
  selected: number;
  // Distinct candidates of this kind after dedupe but before the selection caps,
  // i.e. how many were "found" in the analysed pages.
  available: number;
}

interface InsightsCoverage {
  // Per-kind selected vs available, so the UI can say "showing 6 of 11".
  images: InsightKindSummary[];
  // True when analysis itself was capped (document/page render budget), so even
  // `available` is a lower bound and not every document was scanned.
  partial: boolean;
  documentsAnalysed: number;
  documentsTotal: number;
}

// Live counters reported while a generation is in flight, so the UI can show
// how far along a scan is instead of an indeterminate spinner. `documentsTotal`
// is the number of documents this run actually plans to consider (ranked and
// eligible), not the application's whole document list.
export interface InsightsProgress {
  phase: 'scanning' | 'finalising';
  // Documents opened and analysed so far (coverage uses this too).
  documentsAnalysed: number;
  // Documents finished with, whether analysed or skipped because a budget ran
  // out. This is what drives the progress bar, so it always reaches the total.
  documentsProcessed: number;
  documentsTotal: number;
  pagesRendered: number;
  // Set while a document is being analysed, for a more informative label.
  currentDocument?: string;
  // How far through the current document's chosen pages we are.
  currentPage?: number;
  currentDocumentPages?: number;
}

export type InsightsQueueStatus = 'pending' | 'in_progress' | 'completed' | 'failed' | 'cancelled';

// One queued insights scan. Scans are serialised (generation is CPU-heavy) and
// deduplicated by reference, so this is also the observable state of the work.
export interface InsightsQueueItem {
  id: string;
  reference: string;
  authorityId?: string;
  depth: 'quick' | 'deep';
  status: InsightsQueueStatus;
  error?: string;
  enqueuedAt: string;
  startedAt?: string;
  completedAt?: string;
  cancelledAt?: string;
  progress?: InsightsProgress;
}

export interface ApplicationInsights {
  version: number;
  // Which strategy produced this, so changing strategy/version invalidates the
  // cached insights without touching the (reusable) rendered artifacts.
  strategy: { id: string; version: number };
  generatedAt: string;
  // mtime/size of each source document at generation time, for cache validity.
  source: { filename: string; mtimeMs: number; size: number }[];
  summary: InsightSummary;
  // Curated highlights (capped, diverse) shown by default.
  images: InsightImage[];
  // Every distinct candidate found in the analysed pages, before the selection
  // caps. Lets the UI offer "show all found". Optional for older caches.
  found?: InsightImage[];
  // Which budget the generation used. `deep` scans more documents/pages.
  depth?: 'quick' | 'deep';
  comments: InsightCommentTally;
  // Optional for caches written before coverage tracking.
  coverage?: InsightsCoverage;
  // Every page the interpreter rendered, accepted or rejected. Optional for
  // caches written before it existed; the review UI regenerates to get it.
  pages?: InsightPage[];
  // Live counters on a partial snapshot published mid-generation. Optional for
  // finished results, which report the same figures in `coverage`.
  progress?: InsightsProgress;
  // False on a snapshot written while a generation is still running. A partial
  // snapshot is never treated as a valid cache (`isCurrent`), so an interrupted
  // run is refreshed rather than served as if it were final. Absent means true.
  complete?: boolean;
}
