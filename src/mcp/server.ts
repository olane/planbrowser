import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PlanBrowserClient } from './client.js';
import { registerTools } from './tools.js';

export const MCP_SERVER_NAME = 'planbrowser';
export const MCP_SERVER_VERSION = '1.0.0';

export function createMcpServer(client: PlanBrowserClient): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    {
      instructions:
        'PlanBrowser holds UK planning applications downloaded from council portals. Use list_applications to find one, get_application for its metadata and document filenames, search_documents and read_document to read the documents, and get_comments for neighbour comments. search_planit finds applications that are not downloaded yet; download_application fetches one.',
    },
  );
  registerTools(server, client);
  return server;
}
