const { app, BrowserWindow, nativeImage, session } = require("electron");
const path = require("node:path");
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const windows = BrowserWindow.getAllWindows();
    if (windows.length > 0) {
      const win = windows[0];
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  const { initLogger, closeLogger } = require("./logger");
  const settingsManager = require("./settings");
  const { setupAutoUpdater } = require("./updater");
  const steamworksManager = require("./steamworksManager");
  const { registerIpcHandlers } = require("./ipcHandlers");

  // Optimize V8 engine memory footprint for the main process and renderers
  app.commandLine.appendSwitch(
    "js-flags",
    "--max-old-space-size=512 --optimize-for-size",
  );
  app.commandLine.appendSwitch(
    "autoplay-policy",
    "no-user-gesture-required",
  );

  if (
    process.platform === "linux" &&
    typeof app.setDesktopName === "function"
  ) {
    app.setDesktopName("DzLinux");
  }

  const createWindow = () => {
    const win = new BrowserWindow({
      width: 1400,
      height: 800,
      frame: false,
      icon: nativeImage.createFromPath(
        path.join(__dirname, "..", "assets", "icon.png"),
      ),
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
      },
    });

    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => {
      event.preventDefault();
    });
    win.webContents.on("will-redirect", (event) => {
      event.preventDefault();
    });
    win.webContents.on("will-attach-webview", (event) => {
      event.preventDefault();
    });

    win.loadFile(path.join(__dirname, "..", "index.html"));
    return win;
  };

  try {
    const initialSettings = settingsManager.loadSettings();
    if (initialSettings.nativeWayland && process.env.XDG_SESSION_TYPE === "wayland") {
      app.commandLine.appendSwitch("enable-features", "UseOzonePlatform");
      app.commandLine.appendSwitch("ozone-platform", "wayland");
    }
  } catch (err) {
    process.stderr.write(`Failed to load early settings for Wayland flags: ${err.message}\n`);
  }

  app.whenReady().then(async () => {
    await initLogger();
    if (session && session.defaultSession && typeof session.defaultSession.setPermissionRequestHandler === "function") {
      const ALLOWED_PERMISSIONS = new Set(["clipboard-sanitized-write"]);
      session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
        const isLocalApp =
          typeof webContents?.getURL === "function" &&
          webContents.getURL().startsWith("file://");
        callback(isLocalApp && ALLOWED_PERMISSIONS.has(permission));
      });
    }
    registerIpcHandlers();

    const mainWindow = createWindow();
    setupAutoUpdater(mainWindow);
    const { startWatchlist } = require("./ipc/watchlistHandlers");
    await startWatchlist().catch((error) => console.error("Watchlist startup failed:", error));

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  }).catch((err) => {
    process.stderr.write(`Application startup failed: ${err.message}\n`);
    app.exit(1);
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  let isQuitting = false;
  app.on("before-quit", (event) => {
    if (isQuitting) return;
    isQuitting = true;
    event.preventDefault();
    const shutdownTimeout = setTimeout(() => {
      console.warn("Shutdown timed out, forcing exit");
      app.exit(0);
    }, 5000);

    const serverQuery = require("./serverQuery");

    Promise.allSettled([
      require("./history").stop(),
      require("./ipc/watchlistHandlers").stopWatchlist(),
      Promise.resolve(require("./favoritesQueries").stop()),
      settingsManager.flushSettings(),
      steamworksManager.shutdown(),
      serverQuery.getCacheWriteQueue(),
    ])
      .then(async (results) => {
        for (const result of results) {
          if (result.status === "rejected") console.error("Shutdown task failed:", result.reason);
        }
        await closeLogger();
        clearTimeout(shutdownTimeout);
        app.exit(0);
      })
      .catch(async (err) => {
        console.error("Failed during graceful shutdown:", err);
        await closeLogger();
        clearTimeout(shutdownTimeout);
        app.exit(0);
      });
  });
}
