import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type {
  ApplicationInsights,
  ApplicationMeta,
  Comment,
  DocumentSearchHit,
  InsightsProgress,
  PlanItRecord,
  PlanItResponse,
  QueueItem,
} from '../types.js';
import { DEFAULT_AUTHORITY_ID } from '../authorities.js';
import { safeReference } from '../refs.js';
import type { PlanBrowserClient } from './client.js';

function jsonResult(value: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value) }] };
}

// Tool failures are reported as tool results rather than protocol errors, so the
// model can read the message and adjust (wrong reference, server not running).
async function run(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return jsonResult(await fn());
  } catch (err) {
    return { content: [{ type: 'text', text: (err as Error).message }], isError: true };
  }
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

async function listApplications(client: PlanBrowserClient, args: z.infer<typeof listApplicationsSchema>) {
  const apps = await client.get<ApplicationMeta[]>('/api/applications');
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

async function getApplication(client: PlanBrowserClient, args: z.infer<typeof getApplicationSchema>) {
  const app = await client.get<ApplicationMeta>(applicationPath(args.reference, args.authority));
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

async function getComments(client: PlanBrowserClient, args: z.infer<typeof getCommentsSchema>) {
  const app = await client.get<ApplicationMeta>(applicationPath(args.reference, args.authority));
  if (!app.hasComments) {
    return { total: 0, returned: 0, offset: 0, comments: [] };
  }

  const authorityId = app.authorityId ?? DEFAULT_AUTHORITY_ID;
  const comments = await client.get<Comment[]>(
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
  };
}

const searchDocumentsSchema = z.object({
  reference: z.string().describe('Application reference to search within.'),
  query: z.string().describe('Text to find inside the documents.'),
  authority: z.string().optional().describe('Authority id or name.'),
  limit: z.number().int().min(1).max(50).default(20).describe('Maximum matching documents to return.'),
});

async function searchDocuments(client: PlanBrowserClient, args: z.infer<typeof searchDocumentsSchema>) {
  // The search endpoint returns no hits for an unknown application, so check the
  // reference first; otherwise a typo looks like a clean result.
  await client.get<ApplicationMeta>(applicationPath(args.reference, args.authority));

  const data = await client.get<{ hits: DocumentSearchHit[] }>(
    applicationPath(args.reference, args.authority, '/documents/search', { q: args.query }),
  );
  const hits = data.hits ?? [];
  return {
    total: hits.length,
    returned: Math.min(args.limit, hits.length),
    hits: hits.slice(0, args.limit),
  };
}

const readDocumentSchema = z.object({
  reference: z.string().describe('Application reference.'),
  filename: z.string().describe('Document filename exactly as returned by get_application.'),
  authority: z.string().optional().describe('Authority id or name.'),
  offset: z.number().int().min(0).default(0).describe('Character offset to start at.'),
  limit: z.number().int().min(1).max(50000).default(20000).describe('Maximum characters to return.'),
});

async function readDocument(client: PlanBrowserClient, args: z.infer<typeof readDocumentSchema>) {
  return client.get(
    applicationPath(args.reference, args.authority, `/documents/${encodeURIComponent(args.filename)}/text`, {
      offset: String(args.offset),
      limit: String(args.limit),
    }),
  );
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

async function getInsights(client: PlanBrowserClient, args: z.infer<typeof getInsightsSchema>) {
  const data = await client.get<InsightsResponse>(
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
    })),
    progress: data.progress,
  };
}

const searchPlanitSchema = z.object({
  postcode: z.string().describe('UK postcode to search around.'),
  radius: z.number().min(0.1).max(50).default(2).describe('Search radius in kilometres.'),
  filters: z
    .record(z.string(), z.string())
    .optional()
    .describe(
      'Optional PlanIt filters, e.g. {"app_type":"Full","app_state":"Undecided","start_date":"2026-01-01","recent":"30"}.',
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

async function searchPlanit(client: PlanBrowserClient, args: z.infer<typeof searchPlanitSchema>) {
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

  const data = await client.get<PlanItResponse>(`/api/search?${params.toString()}`);
  const records = (data.records ?? []).slice(0, args.limit).map(compactRecord);
  return {
    total: data.total ?? data.records?.length ?? 0,
    returned: records.length,
    records,
  };
}

const downloadApplicationSchema = z.object({
  reference: z.string().describe('Application reference to download.'),
  authority: z.string().optional().describe('Authority id or PlanIt area name. Defaults to Cambridge.'),
});

async function downloadApplication(client: PlanBrowserClient, args: z.infer<typeof downloadApplicationSchema>) {
  const data = await client.post<{ item: QueueItem; authority: { id: string; name: string } }>('/api/download', {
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

async function getQueue(client: PlanBrowserClient, args: z.infer<typeof getQueueSchema>) {
  const items = await client.get<QueueItem[]>('/api/queue');
  const matched = args.reference ? items.filter((item) => item.reference === args.reference) : items;
  return {
    total: matched.length,
    items: matched.map((item) => ({
      id: item.id,
      reference: item.reference,
      authority: item.authorityId,
      status: item.status,
      progress: item.progress,
      error: item.error,
      enqueuedAt: item.enqueuedAt,
      completedAt: item.completedAt,
    })),
  };
}

export function registerTools(server: McpServer, client: PlanBrowserClient): void {
  server.registerTool(
    'list_applications',
    {
      title: 'List applications',
      description:
        'List planning applications downloaded into PlanBrowser, most recently synced first. Use this to find an application the user already has, by reference, address, description or status.',
      inputSchema: listApplicationsSchema,
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => listApplications(client, args)),
  );

  server.registerTool(
    'get_application',
    {
      title: 'Get application',
      description:
        'Get one downloaded application in full: address, proposal, status, key dates, further information, location and every document filename. Call this before reading documents or comments so you have exact filenames and the authority id.',
      inputSchema: getApplicationSchema,
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => getApplication(client, args)),
  );

  server.registerTool(
    'get_comments',
    {
      title: 'Get comments',
      description:
        "Read neighbour comments for a downloaded application, with each comment's stance (support, object or neutral).",
      inputSchema: getCommentsSchema,
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => getComments(client, args)),
  );

  server.registerTool(
    'search_documents',
    {
      title: 'Search document contents',
      description:
        "Search inside one application's documents by text content and get matching documents with a snippet. The first search on an application extracts text from all its documents, which can take a minute on large applications. Use read_document to read a full document.",
      inputSchema: searchDocumentsSchema,
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => searchDocuments(client, args)),
  );

  server.registerTool(
    'read_document',
    {
      title: 'Read document text',
      description:
        "Read a downloaded document's extracted text in windows. Get filenames from get_application. Works for PDF and .docx; scanned (image-only) PDFs and legacy .doc files have no extractable text. Continue with nextOffset while it is present.",
      inputSchema: readDocumentSchema,
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => readDocument(client, args)),
  );

  server.registerTool(
    'get_insights',
    {
      title: 'Get application insights',
      description:
        "Get PlanBrowser's cached deterministic summary of an application: headline, key points, extracted metrics, comment tally, and the most relevant plans, elevations and renders with their source document and page. Reads the cache only and never starts a scan; a stale cache is marked stale.",
      inputSchema: getInsightsSchema,
      annotations: { readOnlyHint: true },
    },
    (args) => run(() => getInsights(client, args)),
  );

  server.registerTool(
    'search_planit',
    {
      title: 'Search PlanIt',
      description:
        "Search the national PlanIt API for planning applications near a postcode, including ones not downloaded yet. Pass a result's reference to download_application, and its authority as the authority argument.",
      inputSchema: searchPlanitSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (args) => run(() => searchPlanit(client, args)),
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
    (args) => run(() => downloadApplication(client, args)),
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
    (args) => run(() => getQueue(client, args)),
  );
}
