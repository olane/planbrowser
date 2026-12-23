import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PlanBrowserClient } from './client.js';
import { registerTools } from './tools.js';

export const MCP_SERVER_NAME = 'planbrowser';
export const MCP_SERVER_VERSION = '1.0.0';

export interface McpServerOptions {
  // Origin used for document links in tool results. Falls back to the API base
  // URL, which is right for a local server and the stdio bridge.
  publicUrl?: string | undefined;
}

// Document links are built against this origin, so it has to be a bare origin:
// a scheme-less host is accepted (the common copy-paste), a path is not, because
// links are root-relative and would silently lose it.
function publicOrigin(raw: string | undefined, fallback: string): string {
  const value = raw?.trim();
  if (!value) {
    return fallback;
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error(`PLANBROWSER_PUBLIC_URL is not a URL: ${raw}`);
  }
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`PLANBROWSER_PUBLIC_URL must be an origin such as https://plans.example.com, not a path: ${raw}`);
  }
  return url.origin;
}

export function createMcpServer(client: PlanBrowserClient, options: McpServerOptions = {}): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    {
      instructions:
        'PlanBrowser holds UK planning applications downloaded from council portals. Use list_applications to find one, get_application for its metadata and every document with a link, search_documents and read_document to read the documents, get_consultees for statutory consultee responses, and get_comments for neighbour comments. render_page returns a page of a document as an image, so a drawing can be shown to the user. search_planit finds applications that are not downloaded yet; download_application fetches one.',
    },
  );
  registerTools(server, client, { publicUrl: publicOrigin(options.publicUrl, client.baseUrl) });
  return server;
}
