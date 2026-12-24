import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type {
  ApplicationInsights,
  ApplicationInventory,
  ApplicationMeta,
  Comment,
  DocumentMeta,
  DocumentSearchHit,
  InsightsProgress,
  KeyDocument,
  PlanItRecord,
  PlanItResponse,
  QueueItem,
} from '../types.js';
import { DEFAULT_AUTHORITY_ID } from '../authorities.js';
import { documentPath, safeReference } from '../refs.js';
import type { DocumentExtraction } from '../search/search.js';
import type { DocumentIndexJob } from '../search/indexJob.js';
import type { PlanBrowserClient } from './client.js';

function jsonResult(value: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value) }] };
}

// Tool failures are reported as tool results rather than protocol errors, so the
// model can read the message and adjust (wrong reference, server not running).
async function respond(fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (err) {
    return { content: [{ type: 'text', text: (err as Error).message }], isError: true };
  }
}

function run(fn: () => Promise<unknown>): Promise<CallToolResult> {
  return respond(async () => jsonResult(await fn()));
}

// The origin document links are built against: the one the client used, so the
// user can open a link from their own browser.
interface ToolContext {
  client: PlanBrowserClient;
  publicUrl: string;
}

function documentUrl(ctx: ToolContext, authorityId: string | undefined, reference: string, filename: string): string {
  return new URL(documentPath(authorityId, reference, filename), ctx.publicUrl).toString();
}

function applicationPath(
  reference: string,
  authority?: string,
  suffix = '',
  query: Record<string, string> = {},
): string {
  const params = new URLSearchParams(query);
  if (authority) {
    params.set('authority', authority);
  }
  const search = params.toString();
  return `/api/applications/${encodeURIComponent(reference)}${suffix}${search ? `?${search}` : ''}`;
}

function appName(app: ApplicationMeta): string {
  return app.customName?.trim() || app.reference;
}

function summarise(app: ApplicationMeta) {
  return {
    reference: app.reference,
    authority: app.authorityId ?? DEFAULT_AUTHORITY_ID,
    name: appName(app),
    address: app.address,
    description: app.description,
    status: app.status,
    dates: app.dates,
    documentCount: app.documents?.length ?? 0,
    hasComments: !!app.hasComments,
    starred: !!app.starred,
    archived: !!app.archived,
    portalUrl: app.portalUrl,
    scrapedAt: app.scrapedAt,
  };
}

const listApplicationsSchema = z.object({
  query: z
    .string()
    .optional()
    .describe('Case-insensitive text to match against reference, name, address, description or status.'),
  archived: z
    .enum(['exclude', 'only', 'include'])
    .default('exclude')
    .describe('Which archived applications to include. Defaults to excluding them.'),
  starred: z.boolean().optional().describe('Only return starred (favourited) applications.'),
  limit: z.number().int().min(1).max(200).default(50).describe('Maximum applications to return.'),
});

async function listApplications(ctx: ToolContext, args: z.infer<typeof listApplicationsSchema>) {
  const apps = await ctx.client.get<ApplicationMeta[]>('/api/applications');
  const needle = args.query?.trim().toLowerCase();

  const matched = apps.filter((app) => {
    if (args.archived === 'exclude' && app.archived) {
      return false;
    }
    if (args.archived === 'only' && !app.archived) {
      return false;
    }
    if (args.starred === true && !app.starred) {
      return false;
    }
    if (!needle) {
      return true;
    }
    return [app.reference, app.customName, app.address, app.description, app.status].some(
      (value) => typeof value === 'string' && value.toLowerCase().includes(needle),
    );
  });

  matched.sort(
    (a, b) => (b.scrapedAt ?? '').localeCompare(a.scrapedAt ?? '') || a.reference.localeCompare(b.reference),
  );

  return {
    total: matched.length,
    returned: Math.min(args.limit, matched.length),
    applications: matched.slice(0, args.limit).map(summarise),
  };
}

const getApplicationSchema = z.object({
  reference: z.string().describe('Application reference, e.g. "26/03198/FUL".'),
  authority: z.string().optional().describe('Authority id or name, when the reference exists in more than one.'),
});

async function getApplication(ctx: ToolContext, args: z.infer<typeof getApplicationSchema>) {
  const app = await ctx.client.get<ApplicationMeta>(applicationPath(args.reference, args.authority));
  const authorityId = app.authorityId ?? DEFAULT_AUTHORITY_ID;
  return {
    ...summarise(app),
    furtherInformation: app.furtherInformation,
    importantDates: app.importantDates,
    location: app.location
      ? {
          center: app.location.center,
          source: app.location.source,
          hasBoundary: (app.location.polygons?.length ?? 0) > 0,
        }
      : undefined,
    documents: (app.documents ?? []).map((doc) => ({
      filename: doc.localFilename,
      documentType: doc.documentType,
      description: doc.description,
      datePublished: doc.datePublished,
      starred: !!doc.starred,
      note: doc.note,
      url: documentUrl(ctx, authorityId, app.reference, doc.localFilename),
    })),
  };
}

const getCommentsSchema = z.object({
  reference: z.string().describe('Application reference.'),
  authority: z.string().optional().describe('Authority id or name.'),
  stance: z.string().optional().describe('Only comments whose stance contains this text, e.g. "object" or "support".'),
  offset: z.number().int().min(0).default(0).describe('Number of matching comments to skip.'),
  limit: z.number().int().min(1).max(500).default(100).describe('Maximum comments to return.'),
});

async function getComments(ctx: ToolContext, args: z.infer<typeof getCommentsSchema>) {
  const app = await ctx.client.get<ApplicationMeta>(applicationPath(args.reference, args.authority));
  // Statutory consultee responses are published as documents, not comments, and
  // neighbour comments often refer to them. Point at them explicitly so they are
  // not missed, even when there are no neighbour comments at all.
  const consulteeDocuments = (app.documents ?? []).filter(isConsulteeResponse).length;
  const consulteeHint = consulteeDocuments
    ? {
        consulteeDocuments,
        hint: `${consulteeDocuments} consultee response document(s) are not included above; use get_consultees.`,
      }
    : {};
  if (!app.hasComments) {
    return { total: 0, returned: 0, offset: 0, comments: [], ...consulteeHint };
  }

  const authorityId = app.authorityId ?? DEFAULT_AUTHORITY_ID;
  const comments = await ctx.client.get<Comment[]>(
    `/api/documents/${encodeURIComponent(authorityId)}/${encodeURIComponent(safeReference(app.reference))}/comments.json`,
  );
  const needle = args.stance?.trim().toLowerCase();
  const matched = needle
    ? comments.filter((comment) => (comment.stance ?? '').toLowerCase().includes(needle))
    : comments;

  return {
    total: matched.length,
    returned: Math.min(args.limit, Math.max(0, matched.length - args.offset)),
    offset: args.offset,
    comments: matched.slice(args.offset, args.offset + args.limit).map((comment) => ({
      address: comment.address,
      stance: comment.stance,
      date: comment.date,
      text: comment.text,
    })),
    ...consulteeHint,
  };
}

// Idox portals publish statutory consultee responses (the county highway
// authority, the Environment Agency, a campaign group) as documents with a
// "Consultee" document type, not as comments. A notification list is not a
// response and is excluded.
const CONSULTEE_RESPONSE = /consultee|consultation response|statutory response/i;
const NOT_A_RESPONSE = /notification list|notified neighbours/i;

function isConsulteeResponse(doc: DocumentMeta): boolean {
  const type = doc.documentType ?? '';
  return CONSULTEE_RESPONSE.test(type) && !NOT_A_RESPONSE.test(type);
}

const getConsulteesSchema = z.object({
  reference: z.string().describe('Application reference.'),
  authority: z.string().optional().describe('Authority id or name.'),
});

async function getConsultees(ctx: ToolContext, args: z.infer<typeof getConsulteesSchema>) {
  const app = await ctx.client.get<ApplicationMeta>(applicationPath(args.reference, args.authority));
  const authorityId = app.authorityId ?? DEFAULT_AUTHORITY_ID;
  const responses = (app.documents ?? []).filter(isConsulteeResponse);

  // One consultee can file several files (a letter and a scanned copy, or
  // several attachments), so group them under the name they filed as.
  const groups = new Map<string, { name: string; documents: ReturnType<typeof consulteeDocument>[] }>();
  for (const doc of responses) {
    const name = (doc.description || doc.documentType || 'Consultee').trim();
    const group = groups.get(name) ?? { name, documents: [] };
    group.documents.push(consulteeDocument(ctx, authorityId, app.reference, doc));
    groups.set(name, group);
  }

  return {
    total: groups.size,
    consultees: [...groups.values()],
    ...(responses.length === 0
      ? {
          hint: 'No consultee responses are stored as documents for this application. Check get_comments, or search_documents for the consultee by name.',
        }
      : {}),
  };
}

function consulteeDocument(
  ctx: ToolContext,
  authorityId: string,
  reference: string,
  doc: DocumentMeta,
): { filename: string; documentType: string; datePublished: string; url: string } {
  return {
    filename: doc.localFilename,
    documentType: doc.documentType,
    datePublished: doc.datePublished,
    url: documentUrl(ctx, authorityId, reference, doc.localFilename),
  };
}

const searchDocumentsSchema = z.object({
  reference: z.string().describe('Application reference to search within.'),
  query: z.string().describe('Text to find inside the documents.'),
  authority: z.string().optional().describe('Authority id or name.'),
  limit: z.number().int().min(1).max(50).default(20).describe('Maximum matching documents to return.'),
});

async function searchDocuments(ctx: ToolContext, args: z.infer<typeof searchDocumentsSchema>) {
  // Also gives the authority id that document links need.
  const app = await ctx.client.get<ApplicationMeta>(applicationPath(args.reference, args.authority));
  const authorityId = app.authorityId ?? DEFAULT_AUTHORITY_ID;

  const data = await ctx.client.get<{ hits: DocumentSearchHit[]; extraction?: DocumentExtraction }>(
    applicationPath(args.reference, args.authority, '/documents/search', { q: args.query }),
  );
  const hits = data.hits ?? [];
  const extraction = data.extraction;

  return {
    total: hits.length,
    returned: Math.min(args.limit, hits.length),
    hits: hits.slice(0, args.limit).map((hit) => ({
      filename: hit.filename,
      documentType: hit.documentType,
      description: hit.description,
      datePublished: hit.datePublished,
      matches: hit.matches,
      offset: hit.offset,
      snippet: hit.snippet,
      ...(hit.drawingNumber ? { drawingNumber: hit.drawingNumber } : {}),
      ...(hit.matchedIn ? { matchedIn: hit.matchedIn } : {}),
      url: documentUrl(ctx, authorityId, app.reference, hit.filename),
    })),
    ...(extraction ? { extraction } : {}),
    ...(hits.length === 0
      ? {
          hint:
            extraction && extraction.withText === 0
              ? 'No document in this application has extractable text: scanned PDFs and legacy .doc files have none. Use render_page to see a scanned page.'
              : 'No document text, filename or description contains this term. Try a shorter or different term, or a drawing number such as "23006/002".',
        }
      : {}),
  };
}

const readDocumentSchema = z.object({
  reference: z.string().describe('Application reference.'),
  filename: z.string().describe('Document filename exactly as returned by get_application.'),
  authority: z.string().optional().describe('Authority id or name.'),
  query: z
    .string()
    .optional()
    .describe(
      'Text to find in the document. The window starts just before its first occurrence, instead of at offset.',
    ),
  offset: z.number().int().min(0).default(0).describe('Character offset to start at. Ignored when query is given.'),
  limit: z.number().int().min(1).max(50000).default(20000).describe('Maximum characters to return.'),
});

interface DocumentTextResponse {
  filename: string;
  text: string;
  total: number;
  offset: number;
  limit: number;
  nextOffset?: number;
  match?: { offset: number; length: number } | null;
  textAvailable: boolean;
}

async function readDocument(ctx: ToolContext, args: z.infer<typeof readDocumentSchema>) {
  const data = await ctx.client.get<DocumentTextResponse>(
    applicationPath(args.reference, args.authority, `/documents/${encodeURIComponent(args.filename)}/text`, {
      offset: String(args.offset),
      limit: String(args.limit),
      ...(args.query ? { q: args.query } : {}),
    }),
  );
  if (args.query && data.match === null) {
    return {
      ...data,
      hint: `"${args.query}" does not occur in this document (${data.total} characters). Read from offset 0, or search the application for a document that mentions it.`,
    };
  }
  return data;
}

const renderPageSchema = z.object({
  reference: z.string().describe('Application reference.'),
  filename: z.string().describe('PDF filename exactly as returned by get_application.'),
  page: z.number().int().min(1).default(1).describe('1-based page number.'),
  authority: z.string().optional().describe('Authority id or name.'),
  width: z
    .number()
    .int()
    .min(400)
    .max(2400)
    .default(800)
    .describe(
      'Image width in pixels. A dense drawing at 1400 or more can exceed a client result limit once base64-encoded; raise it only for a crop.',
    ),
  crop: z
    .object({
      x: z.number().min(0).max(1),
      y: z.number().min(0).max(1),
      width: z.number().min(0.01).max(1),
      height: z.number().min(0.01).max(1),
    })
    .optional()
    .describe(
      'Region of the page to return, as fractions from the top left, such as {x: 0.55, y: 0.75, width: 0.45, height: 0.25} for a title block. The region is rendered at the requested width, so a crop can be both small and readable; the page render is capped, so a crop narrower than a fifth of the page needs a width below 800.',
    ),
});

// Returns the page as an image, so a drawing inside a large appendix can be
// shown rather than described. The text block repeats the document link with
// #page=N so the same page can be opened at full resolution.
async function renderPage(ctx: ToolContext, args: z.infer<typeof renderPageSchema>): Promise<CallToolResult> {
  const png = await ctx.client.getBinary(
    applicationPath(
      args.reference,
      args.authority,
      `/documents/${encodeURIComponent(args.filename)}/page/${args.page}`,
      {
        width: String(args.width),
        ...(args.crop ? { crop: `${args.crop.x},${args.crop.y},${args.crop.width},${args.crop.height}` } : {}),
      },
    ),
  );
  const app = await ctx.client.get<ApplicationMeta>(applicationPath(args.reference, args.authority));
  const authorityId = app.authorityId ?? DEFAULT_AUTHORITY_ID;
  const url = `${documentUrl(ctx, authorityId, app.reference, args.filename)}#page=${args.page}`;
  return {
    content: [
      { type: 'image', data: png.toString('base64'), mimeType: 'image/png' },
      {
        type: 'text',
        text: JSON.stringify({
          reference: app.reference,
          filename: args.filename,
          page: args.page,
          width: args.width,
          url,
        }),
      },
    ],
  };
}

const indexDocumentsSchema = z.object({
  reference: z.string().describe('Application reference.'),
  authority: z.string().optional().describe('Authority id or name.'),
});

// Extraction over a large pack can take a minute. This starts it in the
// background and reports progress; call it again to poll.
async function indexDocuments(ctx: ToolContext, args: z.infer<typeof indexDocumentsSchema>) {
  return ctx.client.post<DocumentIndexJob>(applicationPath(args.reference, args.authority, '/documents/index'), {
    authority: args.authority,
  });
}

interface InsightsResponse {
  status: 'none' | 'running' | 'ready' | 'error';
  insights?: ApplicationInsights;
  progress?: InsightsProgress;
  error?: string;
  stale?: boolean;
}

const getInsightsSchema = z.object({
  reference: z.string().describe('Application reference.'),
  authority: z.string().optional().describe('Authority id or name.'),
});

async function getInsights(ctx: ToolContext, args: z.infer<typeof getInsightsSchema>) {
  const app = await ctx.client.get<ApplicationMeta>(applicationPath(args.reference, args.authority));
  const authorityId = app.authorityId ?? DEFAULT_AUTHORITY_ID;
  const data = await ctx.client.get<InsightsResponse>(
    applicationPath(args.reference, args.authority, '/insights', { refresh: '0' }),
  );
  if (data.status === 'none') {
    return {
      status: 'none',
      hint: 'No insights have been generated for this application yet. Read its documents with search_documents and read_document instead.',
    };
  }
  if (data.status === 'error') {
    return { status: 'error', error: data.error };
  }
  if (!data.insights) {
    return { status: data.status, progress: data.progress };
  }

  const insights = data.insights;
  return {
    status: data.status,
    ...(data.stale
      ? { stale: true, note: 'Cached from an earlier scan; the documents have changed since it was generated.' }
      : {}),
    generatedAt: insights.generatedAt,
    depth: insights.depth,
    summary: insights.summary,
    comments: insights.comments,
    coverage: insights.coverage,
    imageCount: insights.images.length,
    images: insights.images.slice(0, 30).map((image) => ({
      kind: image.kind,
      label: image.label,
      page: image.page,
      filename: image.localFilename,
      score: image.score,
      url: `${documentUrl(ctx, authorityId, app.reference, image.localFilename)}#page=${image.page}`,
      imageUrl: new URL(
        `/api/applications/${encodeURIComponent(app.reference)}/insights/images/${encodeURIComponent(image.imageFile)}?authority=${encodeURIComponent(authorityId)}`,
        ctx.publicUrl,
      ).toString(),
    })),
    progress: data.progress,
  };
}

const getKeyDocumentsSchema = z.object({
  reference: z.string().describe('Application reference, e.g. "26/01872/OUT".'),
  authority: z.string().optional().describe('Authority id or name, when the reference exists in more than one.'),
});

async function getKeyDocuments(ctx: ToolContext, args: z.infer<typeof getKeyDocumentsSchema>) {
  const data = await ctx.client.get<{ authority: string; documents: KeyDocument[] }>(
    applicationPath(args.reference, args.authority, '/key-documents'),
  );
  return {
    reference: args.reference,
    authority: data.authority,
    documents: data.documents.map((doc) => ({
      filename: doc.filename,
      description: doc.description,
      documentType: doc.documentType,
      datePublished: doc.datePublished,
      reason: doc.reason,
      url: documentUrl(ctx, data.authority, args.reference, doc.filename),
      also: doc.alternatives.map((alt) => ({
        filename: alt.filename,
        description: alt.description,
        datePublished: alt.datePublished,
        superseded: alt.superseded,
        url: documentUrl(ctx, data.authority, args.reference, alt.filename),
      })),
    })),
  };
}

const searchPlanitSchema = z.object({
  postcode: z.string().describe('UK postcode to search around.'),
  radius: z.number().min(0.1).max(50).default(2).describe('Search radius in kilometres.'),
  filters: z
    .record(z.string(), z.string())
    .optional()
    .describe(
      'Optional PlanIt filters, e.g. {"app_type":"Full","app_state":"Undecided","start_date":"2026-01-01","recent":"30"}. Set "search" for keywords, within the radius only, e.g. {"search":"\\"solar panel\\" or photovoltaic"}; double quotes keep a phrase together and or accepts alternatives. A reference returns that application and its condition-discharge and amendment children.',
    ),
  sort: z
    .object({
      field: z
        .string()
        .describe(
          'start_date, decided_date, last_changed, last_different, distance, address, postcode, app_type or app_state.',
        ),
      order: z.enum(['asc', 'desc']).default('desc'),
    })
    .optional(),
  limit: z.number().int().min(1).max(100).default(25).describe('Maximum records to return.'),
});

function compactRecord(record: PlanItRecord) {
  return {
    reference: record.uid,
    name: record.name,
    address: record.address,
    postcode: record.postcode,
    authority: record.area_name,
    appType: record.app_type,
    status: record.app_state,
    description: record.description,
    startDate: record.start_date,
    decidedDate: record.decided_date,
    distanceKm: record.distance,
    url: record.url,
  };
}

async function searchPlanit(ctx: ToolContext, args: z.infer<typeof searchPlanitSchema>) {
  const params = new URLSearchParams({ postcode: args.postcode, radius: String(args.radius) });
  for (const [key, value] of Object.entries(args.filters ?? {})) {
    if (value) {
      params.set(key, value);
    }
  }
  if (args.sort) {
    params.set('sort', args.sort.field);
    params.set('order', args.sort.order);
  }

  const data = await ctx.client.get<PlanItResponse>(`/api/search?${params.toString()}`);
  const records = (data.records ?? []).slice(0, args.limit).map(compactRecord);
  return {
    total: data.total ?? data.records?.length ?? 0,
    returned: records.length,
    records,
  };
}

const listDocumentsSchema = z.object({
  reference: z.string().describe('Application reference to list.'),
  authority: z.string().optional().describe('Authority id or PlanIt area name.'),
  refresh: z.boolean().default(false).describe('Read the portal again even when a list is already stored.'),
});

interface InventoryResponse {
  status: 'ready' | 'queued' | 'failed' | 'none';
  inventory?: ApplicationInventory;
  item?: QueueItem;
  error?: string;
}

// The document table is all an agent needs to judge a pack: the drawing number
// lives in the description, so a list answers "is this the application I want?"
// without fetching a single file.
function inventoryResult(inventory: ApplicationInventory) {
  return {
    status: 'ready',
    reference: inventory.reference,
    authority: inventory.authorityId,
    address: inventory.address,
    description: inventory.description,
    planningStatus: inventory.status,
    dates: inventory.dates,
    portalUrl: inventory.portalUrl,
    listedAt: inventory.listedAt,
    documentCount: inventory.documents.length,
    documents: inventory.documents.map((doc) => ({
      filename: doc.localFilename,
      documentType: doc.documentType,
      description: doc.description,
      datePublished: doc.datePublished,
    })),
  };
}

function queuedResult(item: QueueItem) {
  return {
    status: 'queued',
    item: {
      id: item.id,
      reference: item.reference,
      authority: item.authorityId,
      status: item.status,
      progress: item.progress,
    },
    note: 'Reading the portal document table takes well under a minute and downloads nothing. Call list_documents again once the read finishes.',
  };
}

async function listDocuments(ctx: ToolContext, args: z.infer<typeof listDocumentsSchema>) {
  if (!args.refresh) {
    const data = await ctx.client.get<InventoryResponse>(
      applicationPath(args.reference, args.authority, '/documents/list'),
    );
    if (data.status === 'ready' && data.inventory) {
      return inventoryResult(data.inventory);
    }

    // Re-enqueueing would reset an item that already failed or is running, so
    // report that state instead: a polling model must not start a fresh portal
    // read on every call, and a failed read must not disappear behind "queued".
    if (data.status === 'failed') {
      return {
        status: 'failed',
        reference: args.reference,
        error: data.error ?? 'The portal read failed.',
        hint: 'Call again with refresh: true to read the portal once more.',
      };
    }
    if (data.status === 'queued' && data.item) {
      return queuedResult(data.item);
    }
  }

  const queued = await ctx.client.post<{ item: QueueItem; authority: { id: string; name: string } }>('/api/download', {
    reference: args.reference,
    authority: args.authority,
    listOnly: true,
  });
  return { ...queuedResult(queued.item), authority: queued.authority };
}

const downloadApplicationSchema = z.object({
  reference: z.string().describe('Application reference to download.'),
  authority: z.string().optional().describe('Authority id or PlanIt area name. Defaults to Cambridge.'),
});

async function downloadApplication(ctx: ToolContext, args: z.infer<typeof downloadApplicationSchema>) {
  const data = await ctx.client.post<{ item: QueueItem; authority: { id: string; name: string } }>('/api/download', {
    reference: args.reference,
    authority: args.authority,
  });
  return {
    queued: data.item,
    authority: data.authority,
    note: 'Downloads run in the background and can take several minutes. Check get_queue, then get_application once it completes.',
  };
}

const getQueueSchema = z.object({
  reference: z.string().optional().describe('Only return queue items for this application reference.'),
});

async function getQueue(ctx: ToolContext, args: z.infer<typeof getQueueSchema>) {
  const items = await ctx.client.get<QueueItem[]>('/api/queue');
  const matched = args.reference ? items.filter((item) => item.reference === args.reference) : items;
  return {
    total: matched.length,
    items: matched.map((item) => ({
      id: item.id,
      reference: item.reference,
      authority: item.authorityId,
      status: item.status,
      listOnly: item.listOnly,
      progress: item.progress,
      error: item.error,
      enqueuedAt: item.enqueuedAt,
      completedAt: item.completedAt,
    })),
  };
}

export function registerTools(
  server: McpServer,
  client: PlanBrowserClient,
  options: { publicUrl?: string } = {},
): void {
  const ctx: ToolContext = { client, publicUrl: options.publicUrl ?? client.baseUrl };

  server.registerTool(
    'list_applications',
    {
      title: 'List applications',
      description:
        'List planning applications downloaded into PlanBrowser, most recently synced first. Use this to find an application the user already has, by reference, address, description or status.',
      inputSchema: listApplicationsSchema,
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => listApplications(ctx, args)),
  );

  server.registerTool(
    'get_application',
    {
      title: 'Get application',
      description:
        'Get one downloaded application in full: address, proposal, status, key dates, further information, location and every document with its type, date and a URL. Call this before reading documents or comments so you have exact filenames and the authority id. A document URL opens the PDF; append #page=N to open it at a page, or use render_page to get an image. For an application that has not been downloaded, use list_documents to read its document table without fetching the files.',
      inputSchema: getApplicationSchema,
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => getApplication(ctx, args)),
  );

  server.registerTool(
    'get_comments',
    {
      title: 'Get comments',
      description:
        "Read neighbour comments for a downloaded application, with each comment's stance (support, object or neutral). Statutory consultee responses are documents, not comments: when any exist the result says so, and get_consultees lists them.",
      inputSchema: getCommentsSchema,
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => getComments(ctx, args)),
  );

  server.registerTool(
    'get_consultees',
    {
      title: 'Get consultee responses',
      description:
        'List statutory consultee responses filed as documents, such as the county highway authority, the Environment Agency or a campaign group, grouped by consultee name with a URL for each. Read one with read_document or search_documents.',
      inputSchema: getConsulteesSchema,
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => getConsultees(ctx, args)),
  );

  server.registerTool(
    'search_documents',
    {
      title: 'Search document contents',
      description:
        'Search inside one application\'s documents by text content and get matching documents with a snippet, the character offset of the match and a URL. A query that matches no literal text is also tried as a drawing number, so a citation like "KMC 23006/002" can resolve to the sheet titled "23006/002". The first search on an application extracts text from all its documents, which can take a minute on large applications; index_documents starts that in the background instead.',
      inputSchema: searchDocumentsSchema,
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => searchDocuments(ctx, args)),
  );

  server.registerTool(
    'read_document',
    {
      title: 'Read document text',
      description:
        "Read a downloaded document's extracted text in windows. Get filenames from get_application. Works for PDF and .docx; scanned (image-only) PDFs and legacy .doc files have no extractable text, and render_page can show their pages. Pass query to open the window at the first occurrence instead of scanning offsets; continue with nextOffset while it is present.",
      inputSchema: readDocumentSchema,
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => readDocument(ctx, args)),
  );

  server.registerTool(
    'render_page',
    {
      title: 'Render a document page',
      description:
        'Return one page of a PDF document as an image, so a plan, elevation or render inside a large appendix can be shown to the user. Get exact filenames from get_application; drawing sheets are usually named by their drawing number, which search_documents also matches. The result also includes a URL that opens the same page in the PDF viewer.',
      inputSchema: renderPageSchema,
      annotations: { readOnlyHint: true },
    },
    (args) => respond(() => renderPage(ctx, args)),
  );

  server.registerTool(
    'index_documents',
    {
      title: 'Index document text',
      description:
        'Start extracting the text of every document in an application in the background, so a later search_documents is instant. Returns progress; call it again to poll, or just call search_documents, which extracts on demand.',
      inputSchema: indexDocumentsSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    (args) => run(() => indexDocuments(ctx, args)),
  );

  server.registerTool(
    'get_insights',
    {
      title: 'Get application insights',
      description:
        "Get PlanBrowser's cached deterministic summary of an application: headline, key points, extracted metrics, comment tally, and the most relevant plans, elevations and renders with their source document, page, a link to that page and a thumbnail URL. Reads the cache only and never starts a scan; a stale cache is marked stale.",
      inputSchema: getInsightsSchema,
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => getInsights(ctx, args)),
  );

  server.registerTool(
    'get_key_documents',
    {
      title: 'Get key documents',
      description:
        'Rank the documents that decide an application: decision notices and reports, design codes and parameter plans, the design and access statement, planning statement, environmental statement, transport assessment, legal agreements, amendments and consultee responses. Each row gives a one-line reason and collapses its revisions and other parts into an `also` list. Use this before reading a large pack to decide what matters, then read_document or search_documents with the returned filename.',
      inputSchema: getKeyDocumentsSchema,
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => getKeyDocuments(ctx, args)),
  );

  server.registerTool(
    'search_planit',
    {
      title: 'Search PlanIt',
      description:
        "Search the national PlanIt API for planning applications near a postcode, including ones not downloaded yet. Results are confined to the radius around the postcode, so a search is only as complete as the radius is wide: widen it before concluding an application is absent, and expect nothing from a keyword that only exists further away. Set filters.search to find applications by keyword, which is also how to reach a parent application's children: a reference returns that application and its condition-discharge and amendment cases, which the council portal links child to parent only. Pass a result's reference to download_application, and its authority as the authority argument.",
      inputSchema: searchPlanitSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (args) => run(() => searchPlanit(ctx, args)),
  );

  server.registerTool(
    'list_documents',
    {
      title: 'List application documents',
      description:
        "Read an application's document table from the council portal without downloading any files: filename, document type, date and description for every document, which is usually enough to tell whether a pack holds the drawings you need. Starts a background portal read on the first call and returns the stored list afterwards. Use download_application only for the applications you decide to keep, since it fetches every file.",
      inputSchema: listDocumentsSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    (args) => run(() => listDocuments(ctx, args)),
  );

  server.registerTool(
    'download_application',
    {
      title: 'Download application',
      description:
        'Start downloading an application from its council planning portal into PlanBrowser. It runs in the background and takes minutes; check progress with get_queue, then read it with get_application.',
      inputSchema: downloadApplicationSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    (args) => run(() => downloadApplication(ctx, args)),
  );

  server.registerTool(
    'get_queue',
    {
      title: 'Get download queue',
      description:
        'Check the background download queue: pending, in progress, completed and failed downloads with progress and errors.',
      inputSchema: getQueueSchema,
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => getQueue(ctx, args)),
  );
}
