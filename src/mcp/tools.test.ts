import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createApp } from '../app.js';
import { buildPdf } from '../insights/__fixtures__/pdf.js';
import { INSIGHTS_VERSION } from '../insights/cache.js';
import { PlanBrowserClient } from './client.js';
import { createMcpServer } from './server.js';

const REF = '26/03198/FUL';
const ARCHIVED_REF = '26/00001/HFUL';
const STARRED_REF = '26/00002/HFUL';
const STALE_REF = '26/00003/HFUL';
const STATEMENT = 'The transport statement proposes twelve cycle parking spaces and a new access road.';

let tmpDir: string;
let baseUrl: string;
let httpServer: Server;
let mcpServer: ReturnType<typeof createMcpServer>;
let mcpClient: Client;

function appDir(reference: string): string {
  return path.join(tmpDir, 'cambridge', reference.replaceAll('/', '-'));
}

function writeApplication(reference: string, meta: Record<string, unknown>): void {
  const dir = appDir(reference);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify(meta));
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planbrowser-mcp-'));
  process.env.DOWNLOADS_DIR = tmpDir;

  writeApplication(REF, {
    reference: REF,
    authorityId: 'cambridge',
    address: '1 Mill Road, Cambridge',
    description: 'Redevelopment of the site to provide 42 dwellings.',
    status: 'Undecided',
    dates: { 'Application Received': 'Mon 01 Sep 2026' },
    hasComments: true,
    scrapedAt: '2026-09-02T10:00:00.000Z',
    portalUrl: 'https://example.test/26-03198-FUL',
    location: {
      center: { lat: 52.2, lon: 0.12 },
      bbox: { minLon: 0.1, minLat: 52.1, maxLon: 0.2, maxLat: 52.3 },
      polygons: [
        [
          [
            [0, 0],
            [1, 0],
            [1, 1],
          ],
        ],
      ],
    },
    documents: [
      {
        localFilename: 'Transport Statement.pdf',
        datePublished: '02 Sep 2026',
        documentType: 'Transport Statement',
        description: 'TRANSPORT STATEMENT',
      },
      {
        localFilename: 'Site Plan.pdf',
        datePublished: '02 Sep 2026',
        documentType: 'Drawings',
        description: 'SITE PLAN',
      },
      {
        localFilename: 'Consultee Comments - Camcycle.pdf',
        datePublished: '05 Sep 2026',
        documentType: 'Consultee Comments',
        description: 'CAMCYCLE',
      },
    ],
  });
  fs.writeFileSync(
    path.join(appDir(REF), 'Transport Statement.pdf'),
    buildPdf([{ texts: [{ x: 50, y: 500, size: 12, str: STATEMENT }] }]),
  );
  fs.writeFileSync(
    path.join(appDir(REF), 'Site Plan.pdf'),
    buildPdf([{ texts: [{ x: 50, y: 500, size: 12, str: 'Site plan drawing with access' }] }]),
  );
  fs.writeFileSync(
    path.join(appDir(REF), 'comments.json'),
    JSON.stringify([
      { address: '2 Mill Road', stance: 'object', date: '10 Sep 2026', text: 'Too much traffic.' },
      { address: '4 Mill Road', stance: 'support', date: '11 Sep 2026', text: 'Good use of the site.' },
    ]),
  );

  writeApplication(ARCHIVED_REF, {
    reference: ARCHIVED_REF,
    authorityId: 'cambridge',
    address: '9 High Street',
    description: 'Rear extension',
    status: 'Decided',
    dates: {},
    hasComments: false,
    scrapedAt: '2026-08-01T00:00:00.000Z',
    documents: [],
  });
  writeApplication(STARRED_REF, {
    reference: STARRED_REF,
    authorityId: 'cambridge',
    address: '12 Mill Road',
    description: 'Front extension',
    status: 'Undecided',
    dates: {},
    hasComments: false,
    scrapedAt: '2026-09-03T00:00:00.000Z',
    documents: [],
  });
  // A readable but stale insights cache: the strategy version is behind, so a
  // normal GET would start a refresh.
  writeApplication(STALE_REF, {
    reference: STALE_REF,
    authorityId: 'cambridge',
    address: '3 Mill Road',
    description: 'Stale insights fixture',
    status: 'Undecided',
    dates: {},
    hasComments: false,
    scrapedAt: '2026-09-04T00:00:00.000Z',
    documents: [],
  });
  const staleInsightsDir = path.join(appDir(STALE_REF), 'insights');
  fs.mkdirSync(staleInsightsDir, { recursive: true });
  fs.writeFileSync(
    path.join(staleInsightsDir, 'insights.json'),
    JSON.stringify({
      // Current schema, older strategy: stale rather than unreadable.
      version: INSIGHTS_VERSION,
      strategy: { id: 'heuristic', version: 13 },
      generatedAt: '2026-01-01T00:00:00.000Z',
      source: [],
      summary: { headline: 'Cached headline', points: ['Cached point'], metrics: {} },
      images: [],
      comments: { support: 0, object: 0, neutral: 0, total: 0 },
    }),
  );
  fs.writeFileSync(
    path.join(tmpDir, '_state.json'),
    JSON.stringify({
      version: 1,
      apps: {
        [`cambridge/${ARCHIVED_REF}`]: { starred: true, archived: true },
        [`cambridge/${STARRED_REF}`]: { starred: true, archived: false },
      },
    }),
  );

  const app = createApp();
  httpServer = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  baseUrl = base;

  mcpServer = createMcpServer(new PlanBrowserClient(baseUrl));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await mcpServer.connect(serverTransport);
  mcpClient = new Client({ name: 'planbrowser-test', version: '1.0.0' });
  await mcpClient.connect(clientTransport);
});

afterAll(async () => {
  await mcpClient.close();
  await mcpServer.close();
  await new Promise<void>((resolve) => {
    httpServer.close(() => resolve());
    httpServer.closeAllConnections();
  });
  delete process.env.DOWNLOADS_DIR;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await mcpClient.callTool({ name, arguments: args });
  const first = (result.content as Array<{ type: string; text?: string }>)[0];
  const text = first?.text ?? '';
  return { isError: result.isError === true, text, data: result.isError ? null : JSON.parse(text) };
}

describe('planbrowser MCP tools', () => {
  it('exposes the full tool set', async () => {
    const { tools } = await mcpClient.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'download_application',
      'get_application',
      'get_comments',
      'get_consultees',
      'get_insights',
      'get_key_documents',
      'get_queue',
      'index_documents',
      'list_applications',
      'list_documents',
      'read_document',
      'render_page',
      'search_documents',
      'search_planit',
    ]);
  });

  it('lists active applications, most recently synced first', async () => {
    const active = await call('list_applications');
    expect(active.data.applications.map((app: { reference: string }) => app.reference)).toEqual([
      STALE_REF,
      STARRED_REF,
      REF,
    ]);
    expect(active.data.total).toBe(3);

    const archived = await call('list_applications', { archived: 'only' });
    expect(archived.data.applications.map((app: { reference: string }) => app.reference)).toEqual([ARCHIVED_REF]);

    const all = await call('list_applications', { archived: 'include' });
    expect(all.data.total).toBe(4);
  });

  it('filters by text and by starred, keeping archived out unless asked', async () => {
    const byAddress = await call('list_applications', { query: 'mill road' });
    expect(byAddress.data.applications.map((app: { reference: string }) => app.reference)).toEqual([
      STALE_REF,
      STARRED_REF,
      REF,
    ]);

    const starred = await call('list_applications', { starred: true });
    expect(starred.data.applications.map((app: { reference: string }) => app.reference)).toEqual([STARRED_REF]);
  });

  it('returns an application with its documents and no boundary polygons', async () => {
    const { data } = await call('get_application', { reference: REF });
    expect(data.address).toBe('1 Mill Road, Cambridge');
    expect(data.documents.map((doc: { filename: string }) => doc.filename)).toEqual([
      'Transport Statement.pdf',
      'Site Plan.pdf',
      'Consultee Comments - Camcycle.pdf',
    ]);
    expect(data.documents[1].url).toBe(`${baseUrl}/api/documents/cambridge/26-03198-FUL/Site%20Plan.pdf`);
    expect(data.location.hasBoundary).toBe(true);
    expect(data.location.polygons).toBeUndefined();
    expect(data.documentCount).toBe(3);
  });

  it('ranks the documents that decide the application', async () => {
    const { data } = await call('get_key_documents', { reference: REF });
    expect(data.documents.map((doc: { filename: string }) => doc.filename)).toEqual([
      'Transport Statement.pdf',
      'Consultee Comments - Camcycle.pdf',
    ]);
    expect(data.documents[0].reason).toContain('transport');
    expect(data.documents[0].url).toBe(`${baseUrl}/api/documents/cambridge/26-03198-FUL/Transport%20Statement.pdf`);
  });

  it('reads a document in windows', async () => {
    const first = await call('read_document', { reference: REF, filename: 'Transport Statement.pdf', limit: 15 });
    expect(first.data.text.length).toBe(15);
    expect(first.data.nextOffset).toBe(15);

    const rest = await call('read_document', {
      reference: REF,
      filename: 'Transport Statement.pdf',
      offset: 15,
      limit: 5000,
    });
    expect(first.data.text + rest.data.text).toBe(STATEMENT);
    expect(rest.data.nextOffset).toBeUndefined();
  });

  it('searches document contents and returns snippets, offsets and links', async () => {
    const { data } = await call('search_documents', { reference: REF, query: 'cycle parking' });
    expect(data.hits).toHaveLength(1);
    expect(data.hits[0].filename).toBe('Transport Statement.pdf');
    expect(data.hits[0].snippet.match).toBe('cycle parking');
    expect(data.hits[0].matches).toBe(1);
    expect(data.hits[0].offset).toBe(STATEMENT.indexOf('cycle parking'));
    expect(data.hits[0].url).toBe(`${baseUrl}/api/documents/cambridge/26-03198-FUL/Transport%20Statement.pdf`);
    expect(data.extraction).toEqual({ documents: 3, withText: 2, withoutText: 1 });
  });

  it('opens a document at the first occurrence of a query', async () => {
    const { data } = await call('read_document', {
      reference: REF,
      filename: 'Transport Statement.pdf',
      query: 'cycle parking',
      limit: 40,
    });
    expect(data.match).toEqual({ offset: STATEMENT.indexOf('cycle parking'), length: 'cycle parking'.length });
    expect(data.text).toContain('cycle parking');

    const missing = await call('read_document', {
      reference: REF,
      filename: 'Transport Statement.pdf',
      query: 'Camcycle',
    });
    expect(missing.data.match).toBeNull();
    expect(missing.data.hint).toContain('does not occur');
  });

  it('builds document links from the configured public origin', async () => {
    const server = createMcpServer(new PlanBrowserClient(baseUrl), { publicUrl: 'plans.example.com' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'planbrowser-origin-test', version: '1.0.0' });
    await client.connect(clientTransport);
    try {
      const result = await client.callTool({ name: 'get_application', arguments: { reference: REF } });
      const data = JSON.parse((result.content as Array<{ text: string }>)[0]!.text);
      expect(data.documents[0].url).toBe(
        'https://plans.example.com/api/documents/cambridge/26-03198-FUL/Transport%20Statement.pdf',
      );
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('renders a document page as an image with a link to that page', async () => {
    const result = await mcpClient.callTool({
      name: 'render_page',
      arguments: { reference: REF, filename: 'Site Plan.pdf', page: 1 },
    });
    const [image, text] = result.content as Array<{ type: string; data?: string; mimeType?: string; text?: string }>;
    expect(image!.type).toBe('image');
    expect(image!.mimeType).toBe('image/png');
    expect(Buffer.from(image!.data!, 'base64').subarray(0, 4).toString('hex')).toBe('89504e47');
    expect(JSON.parse(text!.text!).url).toBe(`${baseUrl}/api/documents/cambridge/26-03198-FUL/Site%20Plan.pdf#page=1`);
  });

  it('reports a page that the document does not have', async () => {
    const result = await mcpClient.callTool({
      name: 'render_page',
      arguments: { reference: REF, filename: 'Site Plan.pdf', page: 9 },
    });
    expect(result.isError).toBe(true);
    expect((result.content as Array<{ text: string }>)[0]!.text).toContain('out of range');
  });

  it('lists consultee responses filed as documents', async () => {
    const { data } = await call('get_consultees', { reference: REF });
    expect(data.total).toBe(1);
    expect(data.consultees).toEqual([
      {
        name: 'CAMCYCLE',
        documents: [
          {
            filename: 'Consultee Comments - Camcycle.pdf',
            documentType: 'Consultee Comments',
            datePublished: '05 Sep 2026',
            url: `${baseUrl}/api/documents/cambridge/26-03198-FUL/Consultee%20Comments%20-%20Camcycle.pdf`,
          },
        ],
      },
    ]);
  });

  it('indexes document text in the background', async () => {
    const started = await call('index_documents', { reference: REF });
    expect(['running', 'done']).toContain(started.data.status);

    let status = started.data;
    for (let attempt = 0; attempt < 100 && status.status === 'running'; attempt++) {
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
      status = (await call('index_documents', { reference: REF })).data;
    }
    expect(status.status).toBe('done');
    expect(status.extraction).toEqual({ documents: 3, withText: 2, withoutText: 1 });
  });

  it('filters comments by stance', async () => {
    const all = await call('get_comments', { reference: REF });
    expect(all.data.total).toBe(2);
    expect(all.data.consulteeDocuments).toBe(1);
    expect(all.data.hint).toContain('get_consultees');

    const objections = await call('get_comments', { reference: REF, stance: 'object' });
    expect(objections.data.comments).toEqual([
      { address: '2 Mill Road', stance: 'object', date: '10 Sep 2026', text: 'Too much traffic.' },
    ]);
  });

  it('reports missing insights without starting a scan', async () => {
    const { data } = await call('get_insights', { reference: REF });
    expect(data.status).toBe('none');
    expect(data.hint).toContain('No insights');
  });

  it('returns insights when an authority is given', async () => {
    const { data } = await call('get_insights', { reference: REF, authority: 'cambridge' });
    expect(data.status).toBe('none');
    expect(data.hint).toContain('No insights');
  });

  it('returns a stale cache without starting a scan', async () => {
    const { data } = await call('get_insights', { reference: STALE_REF, authority: 'cambridge' });
    expect(data.status).toBe('ready');
    expect(data.stale).toBe(true);
    expect(data.summary.headline).toBe('Cached headline');

    const queue = await (await fetch(`${baseUrl}/api/insights/queue`)).json();
    expect(queue).toEqual([]);
  });

  it('returns a stored document list for an application that is not downloaded', async () => {
    const LISTED_REF = '26/04000/FUL';
    const dir = appDir(LISTED_REF);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'inventory.json'),
      JSON.stringify({
        reference: LISTED_REF,
        authorityId: 'cambridge',
        address: 'Darwin Green, Cambridge',
        description: 'Reserved matters',
        status: 'Decided',
        dates: { Decision: 'Granted Permission' },
        listedAt: '2026-12-01T09:00:00.000Z',
        documents: [
          {
            localFilename: '24 Feb 2026 - Drawings - 19467-BDW3-5-600 - WINDSOR ROAD CYCLEWAY PROPOSALS.pdf',
            datePublished: '24 Feb 2026',
            documentType: 'Drawings',
            description: '19467-BDW3-5-600 - WINDSOR ROAD CYCLEWAY PROPOSALS',
          },
          {
            localFilename: '24 Feb 2026 - Drawings - SITEWIDE LANDSCAPE MASTERPLAN.pdf',
            datePublished: '24 Feb 2026',
            documentType: 'Drawings',
            description: 'SITEWIDE LANDSCAPE MASTERPLAN',
          },
        ],
      }),
    );

    const { data } = await call('list_documents', { reference: LISTED_REF });
    expect(data.status).toBe('ready');
    expect(data.documentCount).toBe(2);
    expect(data.documents.map((doc: { filename: string }) => doc.filename)).toEqual([
      '24 Feb 2026 - Drawings - 19467-BDW3-5-600 - WINDSOR ROAD CYCLEWAY PROPOSALS.pdf',
      '24 Feb 2026 - Drawings - SITEWIDE LANDSCAPE MASTERPLAN.pdf',
    ]);
    // The pack was never downloaded, so it must not appear as an application.
    const listed = await call('list_applications', { query: LISTED_REF });
    expect(listed.data.total).toBe(0);
  });

  it('reports an empty download queue', async () => {
    const { data } = await call('get_queue');
    expect(data).toEqual({ total: 0, items: [] });
  });

  it('turns API failures into readable tool errors', async () => {
    const missingApp = await call('get_application', { reference: '99/99999/NOPE' });
    expect(missingApp.isError).toBe(true);
    expect(missingApp.text).toContain('Application not found');

    const missingDoc = await call('read_document', { reference: REF, filename: 'Nope.pdf' });
    expect(missingDoc.isError).toBe(true);
    expect(missingDoc.text).toContain('Document not found');

    const missingSearch = await call('search_documents', { reference: '99/99999/NOPE', query: 'anything' });
    expect(missingSearch.isError).toBe(true);
    expect(missingSearch.text).toContain('Application not found');
  });
});
