import { Router, type Request } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { PlanBrowserClient } from './client.js';
import { createMcpServer } from './server.js';

export interface McpRouterOptions {
  // Base URL the tools call. Defaults to the server's own loopback address, so a
  // reverse proxy or TLS in front of the app never gets in the way.
  baseUrl?: string;
  // Public origin used for document links in tool results. Defaults to the
  // request's forwarded host, so a link works from wherever the client reached
  // the server (a domain, a Docker port, or loopback).
  publicUrl?: string;
  // When set, /mcp requires `Authorization: Bearer <token>`.
  token?: string | undefined;
}

// Stateless: each POST gets its own server and transport because every tool is a
// plain request/response over the PlanBrowser API, so there is no session to
// resume.
export function createMcpRouter(options: McpRouterOptions = {}): Router {
  const router = Router();

  router.all('/mcp', async (req, res) => {
    if (options.token && !hasToken(req, options.token)) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).json({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Method not allowed. Use POST.' },
        id: null,
      });
      return;
    }

    try {
      const client = new PlanBrowserClient(options.baseUrl ?? selfBaseUrl(req), options.token);
      const server = createMcpServer(client, {
        publicUrl: options.publicUrl ?? process.env.PLANBROWSER_PUBLIC_URL ?? forwardedBaseUrl(req),
      });
      const transport = new StreamableHTTPServerTransport({
        // No sessionIdGenerator: stateless mode.
        enableJsonResponse: true,
      });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error('MCP request failed:', err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal error' },
          id: null,
        });
      }
    }
  });

  return router;
}

function hasToken(req: Request, token: string): boolean {
  return req.get('authorization') === `Bearer ${token}`;
}

function selfBaseUrl(req: Request): string {
  const port = req.socket.localPort ?? (Number(process.env.PORT) || 3000);
  const encrypted = (req.socket as { encrypted?: boolean }).encrypted === true;
  return `${encrypted ? 'https' : 'http'}://127.0.0.1:${port}`;
}

function firstHeader(raw: string | undefined): string | undefined {
  const first = raw?.split(',')[0]?.trim();
  return first || undefined;
}

// The origin the client actually used, which is what a document link has to
// point at. Behind a reverse proxy that means its forwarded scheme and host;
// without one, the Host header is already correct.
function forwardedBaseUrl(req: Request): string {
  const encrypted = (req.socket as { encrypted?: boolean }).encrypted === true;
  const proto = firstHeader(req.get('x-forwarded-proto')) ?? (encrypted ? 'https' : 'http');
  const host = firstHeader(req.get('x-forwarded-host')) ?? req.get('host');
  return host ? `${proto}://${host}` : selfBaseUrl(req);
}
