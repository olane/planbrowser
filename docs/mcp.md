# Asking an LLM about your applications (MCP)

PlanBrowser can expose your downloaded applications to an MCP client such as Claude Desktop, Claude Code, Cursor or any other MCP-capable assistant. The client's model does the reasoning with its own API key. PlanBrowser stores no key and makes no model calls.

The tools read the same data the UI shows: application metadata, neighbour comments, document text and cached insights. `download_application` fetches an application and `index_documents` warms the text cache; everything else only reads.

## Tools

| Tool | Use |
| --- | --- |
| `list_applications` | Find downloaded applications by reference, address, description or status, filtered by starred or archive state. |
| `get_application` | Full details for one application, including every document with a URL, and the authority id. |
| `list_documents` | Read an application's document table from the portal without downloading any files. |
| `get_comments` | Neighbour comments, with each comment's stance. Says when consultee responses exist as documents. |
| `get_consultees` | Statutory consultee responses filed as documents, grouped by consultee, with a URL for each. |
| `get_key_documents` | Rank the documents that decide an application, with a one-line reason and the revisions and parts collapsed into each row. |
| `search_documents` | Search one application's documents by content and get matching documents with a snippet, the character offset of the match and a URL. Also matches drawing numbers, filenames and descriptions. |
| `read_document` | Read a document's extracted text in windows, or open it at the first occurrence of a query. |
| `render_page` | Return one page of a PDF as an image, so a drawing can be shown rather than described. |
| `index_documents` | Extract every document's text in the background, so a later search is instant. |
| `get_insights` | Cached deterministic summary, extracted metrics and the most relevant plans, elevations and renders, each with a link to its page. |
| `search_planit` | Find applications near a postcode on the national PlanIt API, including ones not downloaded yet. Keyword search is scoped to the radius. |
| `download_application` | Queue an application for download from its council portal. |
| `get_queue` | Check download progress and errors. |

## Listing before downloading

`list_documents` reads the portal's document table and nothing else: filename, document type, date published and description for every document, plus the application's address, proposal and status. It downloads no files, so a 300-document pack is inspected in seconds and skipped if it holds nothing you need. The drawing number is usually in the description, which is often enough to choose between applications before any of them is downloaded.

The first call starts a background portal read and returns `queued`; call it again, or check `get_queue`, and it returns the stored list. A failed read comes back as `failed` with the portal's error rather than starting again, so a polling model cannot loop on it; pass `refresh: true` to retry. A completed download replaces the list, so `get_application` is then the better source.

## Choosing what matters

`get_key_documents` is the same ranked shortlist the viewer's Key Documents tab shows: decision notices and reports, design codes and parameter plans, the design and access statement, planning statement, environmental statement, transport assessment, legal agreements, amendments and consultee responses. Each row has a `reason` in reader's terms and an `also` list of the revisions and other parts collapsed into it, so a 200-document pack becomes a dozen or so rows without hiding the copies. Start here on a large application, then use `read_document` or `search_documents` on the filenames that matter.

## Document links and rendering

Every document comes back with an absolute `url` that serves the PDF, and appending `#page=N` opens it at that page. Links are built against the origin the MCP client used, so they work whether the server is reached on loopback, a Docker port or a domain. Behind a reverse proxy that sets `X-Forwarded-Host` and `X-Forwarded-Proto`, those are used; set `PLANBROWSER_PUBLIC_URL` to override the origin.

`render_page` renders any PDF page, not only ones a plan sits on: get exact filenames from `get_application`, where drawing sheets are usually named by their drawing number. An application's cached insight, when one exists, also names the document and page holding a plan, elevation or render, but nothing generates an insight on demand, so treat it as an optional shortcut rather than the way in.

It returns a PNG at 800px wide by default, because a dense drawing at 1400px or more runs past a megabyte once base64-encoded, which is more than many clients accept in one result. Pass `crop` as fractions of the page, such as `{x: 0.55, y: 0.75, width: 0.45, height: 0.25}` for a title block: the region is rendered at the requested width, so a crop is readable without being large. The page render is capped at 4000px, so a crop narrower than a fifth of the page needs a width below the 800 default; asking for more is refused rather than silently returned smaller.

## Searching PlanIt

`search_planit` needs a postcode and a radius, and every result lies inside that radius. A keyword search covers the same area, so a term that only appears further away returns nothing; widen the radius before concluding an application is missing.

Pass keywords in `filters.search`. Double quotes hold a phrase together, and `or` accepts either alternative:

```json
{"search": "\"solar panel\" or photovoltaic"}
```

Searching a reference returns that application together with its condition-discharge and amendment children, which the council portal links child to parent only, so the parent's own page never lists them:

```json
{"search": "\"21/05434/REM\""}
```

## Response shapes

Results are JSON in a single text block, except `render_page`, which returns an image block followed by a text block with the page's metadata.

`get_application` (documents abbreviated to one entry):

```json
{
  "reference": "24/04575/FUL",
  "authority": "cambridge",
  "status": "Undecided",
  "portalUrl": "https://...",
  "documentCount": 360,
  "documents": [
    {
      "filename": "23 Sep 2026 - Drawings - 25022-KMC-HGN-XX-DR-CH-0101.pdf",
      "documentType": "Drawings",
      "description": "PROPOSED ACCESS",
      "datePublished": "23 Sep 2026",
      "starred": false,
      "url": "https://plans.example.com/api/documents/cambridge/24-04575-FUL/23%20Sep%202026%20-%20..."
    }
  ]
}
```

`search_documents`:

```json
{
  "total": 1,
  "returned": 1,
  "hits": [
    {
      "filename": "Camcycle response.pdf",
      "documentType": "Consultee Comments",
      "description": "CAMCYCLE",
      "datePublished": "12 Nov 2026",
      "matches": 4,
      "offset": 88214,
      "snippet": { "before": "…", "match": "cycle lane", "after": "…" },
      "url": "https://plans.example.com/api/documents/..."
    }
  ],
  "extraction": { "documents": 360, "withText": 341, "withoutText": 19 }
}
```

A hit found by drawing number also carries `drawingNumber` (for example `"23006/002 Rev B"`), and `snippet.match` is the number as it appears in the document.

A hit whose term appears in the document's filename or description rather than its text carries `matchedIn` (`filename` or `description`), and its snippet and offset refer to that field. This is how a scanned sheet, or one that never names the site it serves, is still found by the words the council filed it under. Content hits rank above these title hits.

`read_document` returns `{ filename, text, total, offset, limit, nextOffset?, match?, textAvailable }`. With `query`, `match` is `{ offset, length }` and the window starts shortly before it, or `null` when the document does not contain the query.

`get_comments` returns `{ total, returned, offset, comments: [{ address, stance, date, text }] }`, plus `consulteeDocuments` and a `hint` when consultee responses exist as documents.

`get_consultees`:

```json
{
  "total": 3,
  "consultees": [
    {
      "name": "CAMCYCLE",
      "documents": [
        { "filename": "Camcycle response.pdf", "documentType": "Consultee Comments", "datePublished": "12 Nov 2026", "url": "https://..." }
      ]
    }
  ]
}
```

`get_insights` returns `status`, `generatedAt`, `summary` (`headline`, `points`, `metrics`), `comments` (tally), `coverage`, and `images` with `kind`, `label`, `page`, `filename`, `score`, `url` (the document at that page) and `imageUrl` (the thumbnail).

`index_documents` returns `{ status, progress, extraction? }` where status is `running`, `done` or `error`, and `progress` is `{ done, total, current? }`. Call it again to poll; once the pass has finished it returns `done` while the text cache is unchanged.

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

`PLANBROWSER_TOKEN` protects `/mcp` only. The API, the web UI and the document files under `/api/documents/...` stay open, and the API sends `Access-Control-Allow-Origin: *`, so anyone who can reach the host can download every document in the library. Treat the token as protection for the tools, not for the files.

## What to expect

- Text extraction is lazy. The first content search or read on an application parses every document, which can take a minute on a large application. Later calls are instant. `index_documents` starts that pass in the background and reports progress, so an agent can come back rather than wait on a silent request.
- `search_documents` reports how much of the pack has readable text (`extraction`). Scanned (image-only) PDFs and legacy `.doc` files have none; `render_page` shows their pages.
- `read_document` returns 20,000 characters by default and caps at 50,000. Follow `nextOffset` to continue, or pass `query` to open the window at the first occurrence.
- A query that matches no literal text is tried as a drawing number: spacing, case, hyphens and a `Rev B` suffix are ignored, so a consultee's citation of "KMC 23006/002" finds the sheet titled "23006/002".
- Text is available for PDF and `.docx`. Scanned (image-only) PDFs and legacy `.doc` files return no text.
- `get_insights` reads the cached result and never starts a scan. A stale cache comes back with `stale: true`; generate fresh insights in the Insights tab.
- Full-text search is per application. Ask for `search_documents` on each application you care about.
- Run one PlanBrowser per downloads directory. The bridge attaches to the running server and never starts a second writer.
