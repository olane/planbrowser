# planbrowser

A tool to search for and download documents for Cambridgeshire planning applications, with a web UI (Vue) and an API backend to search, download, and view applications in your browser.

## Features

- **Search** the [PlanIt API](https://www.planit.org.uk/) by postcode and radius, with optional filters (application type, state, date ranges, etc.)
- **Download** applications from any [Idox Public Access](https://www.idoxgroup.com/) planning portal using headless browser automation (Playwright). 230+ UK authorities are configured in `src/authorities.ts` (generated from the PlanIt API); Cambridge (Greater Cambridge) is the default and the only one with map geometry configured.
- **Extract documents** from applications, batching bulk downloads where possible, with incremental re-scraping (already-downloaded files are skipped)
- **Scrape comments** submitted by neighbours for each application
- **Progressive downloads**: each application is fetched in order of value — main details first, then comments, then document files — and everything is committed to disk as it arrives, so an application can be opened and read in the browser before its download has finished (the page updates as more data lands)
- **View** application metadata, key dates, documents, comments, and location on a map in the browser
- **Colour map pins** by application type or outcome on the search, active, and archived maps, with a matching legend
- **Search inside documents** — search a downloaded application's documents by *contents* as well as by name/metadata, with matching terms highlighted and a context snippet shown inline; a "Contents" toggle limits the search to names/metadata only. Text is extracted lazily and cached per document, so the first search on an application is the slow one and later searches are instant. Supported formats: PDF and Word `.docx`; legacy `.doc` and scanned (image-only) PDFs have no extractable text and won't match.
- **Background queue** for processing download requests sequentially, with a 5-second delay between applications to avoid rate limiting
- **Favourite/star** applications so they float to the top of the list, and **archive** applications so they move to a separate Archived page
- **Favourite/star individual documents** and attach **notes** to them; starred documents are grouped under a Favourites tab on each application's page
- **Bulk sync** from the Home header with one-click buttons: sync *everything*, *all starred*, or *all still awaiting a decision* (each shows a count; any other combination is done per application via its card icon). Archived applications are excluded from bulk sync. While the queue runs, the buttons become a live progress indicator that stays until it drains.
- **Per-application sync** via an icon on every application card (including on the Archived page) that shows queued/syncing state and doubles as a retry on failure
- **Activity feed** showing what changed each time a synced application was re-scraped (new documents, status changes, new comments, etc.)
- **Saved searches** on the search page: save a postcode/radius/filter combination and re-run it later. Each saved search remembers when it was last run and which applications that run returned, so freshly-appeared results are highlighted as new.
- **Application insights** (beta, last tab): a deterministic, on-demand summary of what's proposed — key points, extracted metrics (dwellings, storeys, floorspace, …) and neighbour comment sentiment — alongside a gallery of the most relevant images, plans, elevations, sections and renders found inside the application's documents. Generation is cached per application; scans run through a serial queue (visible on the Queue page) with live, accurate progress; see [docs/insights.md](docs/insights.md).
- **Ask an LLM about your applications** through an MCP server, so Claude, Cursor or any MCP client can search your library, read document text, comments and consultee responses, link to any document, render a drawing page as an image, and fetch insights using its own API key. See [docs/mcp.md](docs/mcp.md).

## Requirements

- Node.js (>= 20, for `Promise.withResolvers`)
- Playwright browsers installed (`npx playwright install chromium`)

## Usage

Start both the API server and the web frontend with a single command:

```bash
npm run dev
```

This runs the API server and the Vite dev server concurrently. Open the displayed URL (e.g. `http://localhost:5173`) in your browser.

To run the parts separately:

```bash
npm run server   # build + run the API server on port 3000
npm run ui       # Vite dev server
```

## Ask an LLM (MCP)

The server exposes an MCP endpoint at `/mcp` on the same port as the UI, so an MCP client can search your library, read documents and comments, and fetch insights with its own model and API key. PlanBrowser stores no key and makes no model calls.

```bash
claude mcp add --transport http planbrowser http://localhost:3000/mcp
```

Claude Desktop needs the stdio bridge (`node dist/mcp/cli.js`). The desktop app serves MCP at `http://127.0.0.1:3923/mcp` while it is open. Setup for both, the tool list and the limits are in [docs/mcp.md](docs/mcp.md).

## Docker

A container image is built automatically by GitHub Actions on every push to `main` and published to `ghcr.io/olane/planbrowser:latest`. It bundles the API server, the built web UI, and Chromium for Playwright, and serves everything on port 3000 (the server serves the UI directly when `NODE_ENV=production`).

### Pull and run

```bash
mkdir -p downloads && chown -R 1000:1000 downloads
docker run -d --name planbrowser \
  -p 3000:3000 \
  --user 1000:1000 \
  -v "$PWD/downloads:/app/downloads" \
  ghcr.io/olane/planbrowser:latest
```

Then open `http://localhost:3000`.

### Docker Compose

```yaml
services:
  planbrowser:
    image: ghcr.io/olane/planbrowser:latest
    user: "1000:1000"
    volumes:
      - ./downloads:/app/downloads
    ports:
      - "3000:3000"
    restart: unless-stopped
```

### Build locally

```bash
docker build -t planbrowser .
docker run -d --name planbrowser -p 3000:3000 -v "$PWD/downloads:/app/downloads" planbrowser
```

### Notes

- All state (downloaded documents, metadata, flags, activity feed) lives in the `downloads/` directory, which must be mounted as a persistent volume.
- The image runs as a non-root user (`1000:1000`), so the mounted `downloads/` directory must be writable by that uid/gid.
- Chromium is bundled via `npx playwright install --with-deps chromium`, so no separate browser install is needed on the host.
- The insights review UI is always available at `/review/<ref>`. Verdicts persist to `<downloads>/insights-reviews.json` and are downloadable from `/api/insights/reviews` for merging into the eval ground truth.

## Electron (desktop app)

Desktop installers are built by GitHub Actions on every version tag (`v*`) and attached to the corresponding [GitHub Release](https://github.com/olane/planbrowser/releases): a macOS `.dmg`, a Windows `.exe` installer, and a Linux `.AppImage`/`.deb`. See [Releasing](#releasing) for how to cut a new version.

### Install

Download the installer for your platform from the latest release and install it as usual:

- **macOS**: open the `.dmg`, drag `planbrowser` into Applications. The app is not signed with an Apple Developer ID, so the first launch is blocked by Gatekeeper — see below.
- **Windows**: run the `.exe` installer (SmartScreen will warn because it's unsigned — choose *More info → Run anyway*).
- **Linux**: make the `.AppImage` executable (`chmod +x planbrowser-*.AppImage`) and run it, or install the `.deb` with `sudo apt install ./planbrowser_*.deb`.

Unlike Docker, the desktop app needs no Playwright browser installed — it reuses its own bundled Chromium for scraping.

### macOS first launch (unsigned app)

The macOS build is ad-hoc signed (not notarized), so on first launch macOS blocks it with *"Apple could not verify planbrowser is free of malware…"*. There is no "Open Anyway" button on the popup itself — bypass it once via either:

1. **System Settings** → **Privacy & Security** → scroll to the Security section → **Open Anyway** (appears after a failed launch attempt), or
2. Terminal:

   ```bash
   xattr -cr /Applications/planbrowser.app
   ```

The app opens normally after that. Each new download needs this step repeated. Eliminating the warning entirely requires a paid Apple Developer ID and notarization.

### Desktop app data

All state (downloaded documents, metadata, flags, activity feed) is stored per-user rather than in the repo, e.g. `~/Library/Application Support/planbrowser/downloads` on macOS.

### Build from source

```bash
npm run electron        # build backend + UI, then launch the app
npm run electron:pack   # build an unpacked .app in release/
npm run electron:dist   # build installers (dmg/zip, exe, AppImage/deb)
```

## Releasing

PlanBrowser publishes two artifacts from this repo:

- a **Docker image** (`ghcr.io/olane/planbrowser:latest`) rebuilt on every push to `main` (see [Docker](#docker));
- **desktop installers** for macOS/Windows/Linux, built from a `v*` tag and attached to the matching [GitHub Release](https://github.com/olane/planbrowser/releases) (see [Electron](#electron-desktop-app)).

To cut a release:

1. Make sure the changes you want to ship are on `main` and the tests pass:

   ```bash
   npm test
   ```

2. Pick the next version. This repo follows [semver](https://semver.org/): bump the **minor** (`X.Y.0`) for new features, the **patch** (`X.Y.Z`) for bug fixes.

3. Bump the `version` field in `package.json`, then commit and push it as its own commit so the tag points at exactly the released state:

   ```bash
   git add package.json
   git commit -m "chore: bump version to X.Y.Z"
   git push origin main
   ```

4. Tag the release and push the tag. GitHub Actions then builds the desktop installers and publishes a GitHub Release with them attached:

   ```bash
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```

5. Watch the release workflow complete, then confirm the installers are attached under <https://github.com/olane/planbrowser/releases>. Release notes are generated automatically; edit them there if you want a curated summary.

To smoke-test the desktop build locally before tagging, run `npm run electron:dist`.

## API

| Method | Endpoint               | Description                                    |
| ------ | ---------------------- | ---------------------------------------------- |
| GET    | `/api/search`          | Search PlanIt by `postcode` and `radius` (km), plus optional filters |
| POST   | `/api/download`        | Enqueue an application for download by `reference` and optional `authority` (id or PlanIt area name; defaults to `cambridge`) |
| GET    | `/api/queue`           | List the download queue                        |
| POST   | `/api/queue/clear`     | Remove completed/failed items from the queue   |
| GET    | `/api/applications`    | List all downloaded applications               |
| PATCH  | `/api/applications/:ref` | Set `starred`/`archived` flags on an application (optional `authority` in body) |
| PATCH  | `/api/documents`         | Set `starred`/`note` on a document (body: `reference`, `filename`, optional `authority`, `starred`, `note`) |
| GET    | `/api/applications/:ref` | Get metadata for a single application (optional `?authority=` to disambiguate) |
| GET    | `/api/applications/:ref/documents/search` | Search one application's documents by content (`?q=` query, optional `?authority=`). Each hit carries `filename`, a highlighted context snippet, the match's character offset and its match count, plus a document URL; the response also says how many documents have readable text. Drawing numbers are matched too, ignoring spacing, case and a `Rev` suffix |
| GET    | `/api/applications/:ref/documents/:filename/text` | Read a document's extracted text in windows (`?offset=`, `?limit=`, optional `?q=` to open at the first match, `?authority=`) |
| POST   | `/api/applications/:ref/documents/index` | Extract every document's text in the background; returns a job with progress. Post again to poll |
| GET    | `/api/applications/:ref/documents/:filename/page/:page` | Render one page of a PDF document as a PNG (`?width=400-2400`, optional `?authority=`). Sends `X-Page-Count` |
| GET    | `/api/applications/:ref/insights` | Get cached insights (summary + most relevant images/plans/renders), or `{ status: 'none' \| 'running' }` with live progress. `?refresh=0` returns a stale cache instead of starting a refresh |
| POST   | `/api/applications/:ref/insights` | Queue an insights scan; poll the GET above until `status: 'ready'` (optional `authority` in body, `deep: true` for a deep scan) |
| GET    | `/api/insights/queue`  | List insights scans (pending, running, finished) with live progress |
| POST   | `/api/insights/queue/clear` | Remove finished insights scans              |
| POST   | `/api/insights/queue/:id/retry` | Retry a failed insights scan            |
| POST   | `/api/insights/queue/:id/cancel` | Cancel a pending or running scan       |
| POST   | `/api/insights/queue/:id/requeue` | Re-queue a cancelled scan             |
| GET    | `/api/applications/:ref/insights/images/:file` | Serve a generated insight thumbnail |
| GET    | `/api/feed`            | List the activity feed (changes detected on re-sync) |
| GET    | `/api/saved-searches`  | List saved searches |
| POST   | `/api/saved-searches`  | Save a search (body: `postcode`, `radius`, optional `filters`) |
| POST   | `/api/saved-searches/:id/run` | Re-run a saved search, recording its results and last-run time. Returns the records plus the previous run's references (for highlighting new results) |
| DELETE | `/api/saved-searches/:id` | Delete a saved search |
| POST   | `/api/sync`            | Enqueue applications for re-sync. Body: `{ starred, awaitingDecision }` (queue apps matching *every* ticked option) or `{ all: true }` (queue everything). Archived applications are never included; an empty body enqueues nothing |
| POST   | `/api/sync-starred`    | Backwards-compatible: enqueue all starred applications (same as `POST /api/sync` with `{ starred: true }`) |
| GET    | `/api/documents/*`     | Serve downloaded files and metadata statically |

Downloaded files are stored under `downloads/<authorityId>/<reference>/`, with `metadata.json` and (when present) `comments.json` alongside the document files.

## Notes on Idox portals

Idox Public Access portals have a number of traps (session-bound URLs, differing document-table layouts, gated document files, …). Everything we've hit is collected in **[docs/idox-portals.md](docs/idox-portals.md)** — read it before touching the scraper. In short: application `applicationDetails.do?keyVal=` pages deep-link reliably, but search-results URLs are session-bound and document files are gated behind bot-protection, so files are downloaded and stored locally rather than linked to.

## Acknowledgements

This tool uses the [PlanIt API](https://www.planit.org.uk/) to search for planning applications, and scrapes document/comment data from Idox Public Access planning portals (by default the [Greater Cambridge planning portal](https://applications.greatercambridgeplanning.org/online-applications)).
