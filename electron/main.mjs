import { app, BrowserWindow, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Stdio bridge mode: an MCP client launches the installed app with this flag to
// reach the running desktop app, so it needs no separate Node install.
if (process.argv.includes('--mcp-bridge')) {
  app.on('window-all-closed', () => {});
  if (process.platform === 'darwin' && app.dock) {
    app.dock.hide();
  }
  // No window exists in this mode, so nothing else ends the process when the
  // client closes the pipe.
  process.stdin.on('close', () => process.exit(0));
  import('../dist/mcp/stdio.js')
    .then(({ runStdioBridge }) =>
      runStdioBridge({ defaultBaseUrl: `http://127.0.0.1:${process.env.PLANBROWSER_MCP_PORT || 3923}` }),
    )
    .catch((err) => {
      console.error('MCP bridge failed to start:', err);
      process.exit(1);
    });
} else if (process.env.PLANBROWSER_SCRAPER_MODE === '1') {
  // Scraper-host mode: Playwright launches this same binary with
  // PLANBROWSER_SCRAPER_MODE=1 to reuse its Chromium for headless scraping. It
  // must create a single hidden window and idle — no server, no visible UI.
  app.on('window-all-closed', () => {});
  if (process.platform === 'darwin' && app.dock) {
    app.dock.hide();
  }
  app.whenReady().then(() => {
    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 820,
      skipTaskbar: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    // Present a normal Chrome UA — some planning portals behave differently
    // (or return no results) when they see an "Electron/..." user agent.
    win.webContents.setUserAgent(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    );
    return win.loadURL('about:blank');
  });
} else {
  // Ensure a stable app name regardless of how Electron is launched (dev vs
  // packaged), so userData ends up at ~/Library/Application Support/planbrowser
  // rather than the generic "Electron".
  app.setName('planbrowser');

  // Resolve the locations of the built UI and backend from the app bundle
  // (works both unpacked and inside app.asar). These must be set *before* the
  // backend's config module is imported, hence the dynamic import below.
  process.env.UI_DIST_DIR = path.join(__dirname, '..', 'ui', 'dist');
  process.env.DOWNLOADS_DIR = process.env.DOWNLOADS_DIR ?? path.join(app.getPath('userData'), 'downloads');

  // Signal to the backend scraper that it's running inside Electron, so it
  // drives this app's own Chromium instead of launching a separate browser.
  process.env.PLANBROWSER_ELECTRON = '1';

  let mainWindow = null;
  let server = null;
  let mcpServer = null;

  const gotSingleInstanceLock = app.requestSingleInstanceLock();
  if (!gotSingleInstanceLock) {
    app.quit();
  } else {
    app.on('second-instance', () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) {
          mainWindow.restore();
        }
        mainWindow.focus();
      }
    });

    app.whenReady().then(async () => {
      const port = await startServer();
      await startMcpServer(port);
      createWindow(port);

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          createWindow(port);
        }
      });
      return undefined;
    });
  }

  async function startServer() {
    const { createApp } = await import('../dist/app.js');
    // Listen on an ephemeral port so we never collide with a running dev
    // server or the Docker container.
    server = await new Promise((resolve) => {
      const s = createApp().listen(0, '127.0.0.1', () => resolve(s));
    });
    return server.address().port;
  }

  // A stable loopback port, separate from the UI's ephemeral one, so an MCP
  // client's URL keeps working across launches.
  async function startMcpServer(uiPort) {
    try {
      const express = (await import('express')).default;
      const cors = (await import('cors')).default;
      const { createMcpRouter } = await import('../dist/mcp/http.js');
      const port = Number(process.env.PLANBROWSER_MCP_PORT) || 3923;
      const mcpApp = express();
      mcpApp.use(cors());
      mcpApp.use(express.json());
      mcpApp.use(createMcpRouter({ baseUrl: `http://127.0.0.1:${uiPort}`, token: process.env.PLANBROWSER_TOKEN }));
      mcpServer = mcpApp.listen(port, '127.0.0.1', () => {
        console.error(`MCP server listening on http://127.0.0.1:${port}/mcp`);
      });
      mcpServer.on('error', (err) => {
        console.error(`MCP server could not listen on port ${port}: ${err.message}`);
      });
    } catch (err) {
      console.error('MCP server failed to start:', err);
    }
  }

  function createWindow(port) {
    mainWindow = new BrowserWindow({
      width: 1280,
      height: 820,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    mainWindow.once('ready-to-show', () => mainWindow.show());

    // Open external links (e.g. the original planning portal pages) in the
    // user's browser rather than inside the app window.
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url);
      return { action: 'deny' };
    });

    mainWindow.loadURL(`http://127.0.0.1:${port}`);
  }

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', () => {
    if (mcpServer) {
      mcpServer.close();
    }
    if (server) {
      server.close();
    }
  });
}
