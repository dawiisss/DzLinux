// System IPC handlers: auto-updates, diagnostics, external links, path/disk
// checks guarded by pathGuard, log access, and custom window controls.

const { ipcMain, shell, BrowserWindow } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { autoUpdater, checkForUpdates, ensureAppImageUpdateChecked, isSystemInstall, canUpdateAppImage } = require("../updater");
const logParser = require("../logParser");
const systemCheck = require("../systemCheck");
const { getLogFilePath } = require("../logger");
const { resolveAllowedPath } = require("./pathGuard");
const { isBoundedString } = require("../validation");

function registerSystemHandlers() {
  ipcMain.handle("get-diagnostics", () => logParser.getRecentLogs());
  ipcMain.handle("get-session-summary", () => logParser.getSessionSummary());
  ipcMain.handle("get-diagnostics-snapshot", () =>
    logParser.getDiagnosticsSnapshot(),
  );
  ipcMain.handle("run-system-compatibility-check", () =>
    systemCheck.runSystemCheck(),
  );

  ipcMain.handle("check-for-updates", async () => {
    const result = await checkForUpdates();
    if (result.kind === "available" && isSystemInstall()) {
      return {
        kind: "system-package",
        currentVersion: result.currentVersion,
        releaseUrl:
          result.updateInfo.downloadUrl ||
          "https://github.com/dawiisss/DzLinux/releases/latest",
      };
    }
    return result;
  });
  ipcMain.handle("download-update", async () => {
    if (!(await canUpdateAppImage())) throw new Error("Update this installation from the release page.");
    if (typeof ensureAppImageUpdateChecked === "function") {
      await ensureAppImageUpdateChecked();
    }
    return autoUpdater
      .downloadUpdate()
      .then(() => true)
      .catch((err) => {
        console.error("Download failed:", err);
        return false;
      });
  });
  ipcMain.handle("install-update", async () => {
    if (!(await canUpdateAppImage())) throw new Error("Update this installation from the release page.");
    autoUpdater.quitAndInstall();
  });

  ipcMain.handle("open-external", (_event, url) => {
    if (typeof url !== "string" || /\s/.test(url)) {
      return Promise.reject(new Error("Invalid URL scheme"));
    }
    for (let i = 0; i < url.length; i++) {
      if (url.charCodeAt(i) < 0x20 || url.charCodeAt(i) === 0x7f) {
        return Promise.reject(new Error("Invalid URL scheme"));
      }
    }
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return Promise.reject(new Error("Invalid URL scheme"));
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return Promise.reject(new Error("Invalid URL scheme"));
    }
    return shell.openExternal(url);
  });

  ipcMain.handle("check-path-exists", async (_event, filePath) => {
    return (await resolveAllowedPath(filePath)) !== null;
  });

  ipcMain.handle("get-disk-space", async (_event, dirPath) => {
    if (typeof dirPath !== "string" || !path.isAbsolute(dirPath)) return null;
    const allowedPath = await resolveAllowedPath(dirPath);
    if (!allowedPath) return null;
    try {
      const stats = await fs.promises.statfs(allowedPath);
      const total = stats.blocks * stats.bsize;
      const free = stats.bavail * stats.bsize;
      const used = total - stats.bfree * stats.bsize;
      return { total, used, free };
    } catch {
      return null;
    }
  });

  const RENDERER_LOG_WINDOW_MS = 1000;
  const RENDERER_LOG_MAX_PER_WINDOW = 50;
  let rendererLogWindowStart = 0;
  let rendererLogCount = 0;

  ipcMain.on("renderer-log", (_event, msg) => {
    if (!isBoundedString(msg)) return;
    const now = Date.now();
    if (now - rendererLogWindowStart >= RENDERER_LOG_WINDOW_MS) {
      rendererLogWindowStart = now;
      rendererLogCount = 0;
    }
    if (rendererLogCount >= RENDERER_LOG_MAX_PER_WINDOW) return;
    rendererLogCount += 1;
    const sanitizedMsg = msg.replace(/[\r\n]+/g, " ");
    console.log(`[RENDERER] ${sanitizedMsg}`);
  });

  ipcMain.handle("open-log-file", () => {
    const logPath = getLogFilePath();
    shell.showItemInFolder(logPath);
  });

  ipcMain.on("window-min", (event) => {
    const win =
      (event && event.sender && typeof BrowserWindow.fromWebContents === "function"
        ? BrowserWindow.fromWebContents(event.sender)
        : null) || BrowserWindow.getFocusedWindow();
    if (win) win.minimize();
  });

  ipcMain.on("window-max", (event) => {
    const win =
      (event && event.sender && typeof BrowserWindow.fromWebContents === "function"
        ? BrowserWindow.fromWebContents(event.sender)
        : null) || BrowserWindow.getFocusedWindow();
    if (win) {
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    }
  });

  ipcMain.on("window-close", (event) => {
    const win =
      (event && event.sender && typeof BrowserWindow.fromWebContents === "function"
        ? BrowserWindow.fromWebContents(event.sender)
        : null) || BrowserWindow.getFocusedWindow();
    if (win) win.close();
  });
}

module.exports = {
  registerSystemHandlers,
};
