import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import express from 'express';
import { createApp } from '../app.js';
import { createMcpRouter } from './http.js';

const REF = '26/03198/FUL';

let tmpDir: string;
let openServer: Server;
let protectedServer: Server;
let openBaseUrl: string;
let openUrl: string;
let protectedUrl: string;

async function listen(app: ReturnType<typeof createApp>): Promise<{ server: Server; url: string }> {
  const server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

async function close(server: Server): Promise<void> {
  const closed = new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  server.closeAllConnections();
  await closed;
}

function initializeRequest() {
  return {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'planbrowser-test', version: '1.0.0' },
    },
  };
}

function postInit(url: string, headers: Record<string, string> = {}) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify(initializeRequest()),
  });
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planbrowser-mcp-http-'));
  process.env.DOWNLOADS_DIR = tmpDir;

  const dir = path.join(tmpDir, 'cambridge', '26-03198-FUL');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'metadata.json'),
    JSON.stringify({
      reference: REF,
      authorityId: 'cambridge',
      address: '1 Mill Road',
      description: 'Redevelopment to provide 42 dwellings',
      status: 'Undecided',
      dates: {},
      hasComments: false,
      scrapedAt: '2026-09-01T00:00:00.000Z',
      documents: [
        {
          localFilename: 'Plan.pdf',
          datePublished: '01 Sep 2026',
          documentType: 'Drawings',
          description: 'SITE PLAN',
        },
      ],
    }),
  );

  const open = await listen(createApp());
  openServer = open.server;
  openBaseUrl = open.url;
  openUrl = `${open.url}/mcp`;

  process.env.PLANBROWSER_TOKEN = 'test-token';
  const protectedApp = await listen(createApp());
  delete process.env.PLANBROWSER_TOKEN;
  protectedServer = protectedApp.server;
  protectedUrl = `${protectedApp.url}/mcp`;
});

afterAll(async () => {
  await close(openServer);
  await close(protectedServer);
  delete process.env.DOWNLOADS_DIR;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('MCP over Streamable HTTP', () => {
  it('completes a handshake and calls a tool', async () => {
    const transport = new StreamableHTTPClientTransport(new URL(openUrl));
    const client = new Client({ name: 'planbrowser-test', version: '1.0.0' });
    await client.connect(transport);

    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toContain('list_applications');

    const result = await client.callTool({ name: 'list_applications', arguments: {} });
    const body = JSON.parse((result.content as Array<{ text: string }>)[0]!.text);
    expect(body.applications.map((app: { reference: string }) => app.reference)).toEqual([REF]);

    await client.close();
  });

  it('serves tools from a separate listener pointed at the UI server', async () => {
    const desktop = express();
    desktop.use(express.json());
    desktop.use(createMcpRouter({ baseUrl: openBaseUrl }));
    const { server, url } = await listen(desktop);

    const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`));
    const client = new Client({ name: 'planbrowser-desktop-test', version: '1.0.0' });
    await client.connect(transport);

    const result = await client.callTool({ name: 'list_applications', arguments: {} });
    const body = JSON.parse((result.content as Array<{ text: string }>)[0]!.text);
    expect(body.applications.map((app: { reference: string }) => app.reference)).toEqual([REF]);

    await client.close();
    await close(server);
  });

  it('builds document links from the forwarded host', async () => {
    const res = await fetch(openUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'X-Forwarded-Host': 'plans.example.com',
        'X-Forwarded-Proto': 'https',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_application', arguments: { reference: REF } },
      }),
    });
    const body = await res.json();
    const data = JSON.parse(body.result.content[0].text);
    expect(data.documents[0].url).toBe('https://plans.example.com/api/documents/cambridge/26-03198-FUL/Plan.pdf');
  });

  it('rejects non-POST requests', async () => {
    const res = await fetch(openUrl);
    expect(res.status).toBe(405);
  });

  it('requires the bearer token when one is configured', async () => {
    const denied = await postInit(protectedUrl);
    expect(denied.status).toBe(401);

    const wrong = await postInit(protectedUrl, { Authorization: 'Bearer nope' });
    expect(wrong.status).toBe(401);

    const allowed = await postInit(protectedUrl, { Authorization: 'Bearer test-token' });
    expect(allowed.status).toBe(200);
    const body = await allowed.json();
    expect(body.result.serverInfo.name).toBe('planbrowser');
  });
});
