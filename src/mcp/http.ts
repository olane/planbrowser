import { Router, type Request } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { PlanBrowserClient } from './client.js';
import { createMcpServer } from './server.js';

export interface McpRouterOptions {
  // Base URL the tools call. Defaults to the server's own loopback address, so a
  // reverse proxy or TLS in front of the app never gets in the way.
  baseUrl?: string;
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
      const server = createMcpServer(client);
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
