import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { PlanBrowserClient } from './client.js';
import { createMcpServer } from './server.js';

export interface StdioBridgeOptions {
  // Used when PLANBROWSER_URL is not set. The desktop app passes its fixed MCP
  // port here.
  defaultBaseUrl?: string;
}

function resolveBaseUrl(options: StdioBridgeOptions): string {
  if (process.env.PLANBROWSER_URL) {
    return process.env.PLANBROWSER_URL;
  }
  if (process.env.PLANBROWSER_MCP_PORT) {
    return `http://127.0.0.1:${process.env.PLANBROWSER_MCP_PORT}`;
  }
  return options.defaultBaseUrl ?? 'http://127.0.0.1:3000';
}

export async function runStdioBridge(options: StdioBridgeOptions = {}): Promise<void> {
  const baseUrl = resolveBaseUrl(options);
  const server = createMcpServer(new PlanBrowserClient(baseUrl, process.env.PLANBROWSER_TOKEN));
  await server.connect(new StdioServerTransport());
  // stdout carries the JSON-RPC stream, so diagnostics must go to stderr.
  console.error(`[planbrowser-mcp] forwarding to ${baseUrl}`);
}
