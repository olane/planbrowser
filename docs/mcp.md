# Asking an LLM about your applications (MCP)

PlanBrowser can expose your downloaded applications to an MCP client such as Claude Desktop, Claude Code, Cursor or any other MCP-capable assistant. The client's model does the reasoning with its own API key. PlanBrowser stores no key and makes no model calls.

The tools read the same data the UI shows: application metadata, neighbour comments, document text and cached insights. `download_application` is the only tool that changes anything.

## Tools

| Tool | Use |
| --- | --- |
| `list_applications` | Find downloaded applications by reference, address, description or status, filtered by starred or archive state. |
| `get_application` | Full details for one application, including every document filename and the authority id. |
| `get_comments` | Neighbour comments, with each comment's stance. |
| `search_documents` | Search one application's documents by content and get matching documents with a snippet. |
| `read_document` | Read a document's extracted text in windows. |
| `get_insights` | Cached deterministic summary, extracted metrics and the most relevant plans, elevations and renders. |
| `search_planit` | Find applications near a postcode on the national PlanIt API, including ones not downloaded yet. |
| `download_application` | Queue an application for download from its council portal. |
| `get_queue` | Check download progress and errors. |

## Connect

The server exposes MCP over Streamable HTTP at `/mcp`, on the same port as the UI and API. Each request is handled independently, so there is no session to resume.

### Claude Code and other HTTP clients

```bash
claude mcp add --transport http planbrowser http://localhost:3000/mcp
```

Use the instance's own URL for Docker on another machine. In Cursor, add a remote MCP server with the same URL. Any client that supports Streamable HTTP can connect this way.

### Claude Desktop (stdio)

Claude Desktop launches a local process, so use the bridge script from a checkout. It forwards to the running server:

```json
{
  "mcpServers": {
    "planbrowser": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/planbrowser/dist/mcp/cli.js"],
      "env": {
        "PLANBROWSER_URL": "http://localhost:3000"
      }
    }
  }
}
```

The config lives at `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS, `%APPDATA%\Claude\claude_desktop_config.json` on Windows and `~/.config/Claude/claude_desktop_config.json` on Linux. Set `command` to the absolute path of `node` from `which node`; GUI apps on macOS often do not inherit your shell PATH.

For Docker on another machine, keep the script and change `PLANBROWSER_URL` to that instance.

### Desktop app

The desktop app listens for MCP on a fixed loopback port, separate from its random UI port, so the URL keeps working across launches:

```
http://127.0.0.1:3923/mcp
```

The app must be open. Override the port with `PLANBROWSER_MCP_PORT` on both the app and the bridge.

Claude Desktop can launch the installed app as the bridge, which needs no separate Node install:

```json
{
  "mcpServers": {
    "planbrowser": {
      "command": "/Applications/planbrowser.app/Contents/MacOS/planbrowser",
      "args": ["--mcp-bridge"]
    }
  }
}
```

On Windows and Linux, use the installed `planbrowser` executable with the same `--mcp-bridge` argument.

## Auth

Private use needs no configuration. If you set `PLANBROWSER_TOKEN` on the server, `/mcp` requires `Authorization: Bearer <token>`, and the stdio bridge sends it from the same environment variable.

```bash
docker run ... -e PLANBROWSER_TOKEN=your-token ...
```

HTTP clients send the header themselves:

```bash
claude mcp add --transport http planbrowser https://plans.example.com/mcp \
  --header "Authorization: Bearer your-token"
```

MCP OAuth is not implemented. For an instance reachable from the internet, keep it behind a VPN or a reverse proxy with its own auth.

## What to expect

- Text extraction is lazy. The first content search or read on an application parses every document, which can take a minute on a large application. Later calls are instant.
- `read_document` returns 20,000 characters by default and caps at 50,000. Follow `nextOffset` to continue.
- Text is available for PDF and `.docx`. Scanned (image-only) PDFs and legacy `.doc` files return no text.
- `get_insights` reads the cached result and never starts a scan. A stale cache comes back with `stale: true`; generate fresh insights in the Insights tab.
- Full-text search is per application. Ask for `search_documents` on each application you care about.
- Run one PlanBrowser per downloads directory. The bridge attaches to the running server and never starts a second writer.
