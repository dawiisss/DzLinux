const { autoUpdater } = require("electron-updater");
const { app, BrowserWindow } = require("electron");
const axios = require("axios");
const fs = require("node:fs");
const path = require("node:path");

autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = false;
autoUpdater.logger = console;

const REPO_OWNER = "dawiisss";
const REPO_NAME = "DzLinux";
const RELEASE_PAGE = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
let hasCheckedAppImageMetadata = false;
let primaryWindow = null;
let registeredHandlers = null;

function isSystemInstall() {
  if (!app.isPackaged || isAppImage()) return false;
  const appPath = app.getAppPath();
  return appPath.startsWith("/opt/") || appPath.startsWith("/usr/");
}

function isAppImage() {
  return !!process.env.APPIMAGE;
}

async function canUpdateAppImage() {
  const image = process.env.APPIMAGE;
  if (!image || !path.isAbsolute(image)) return false;
  try {
    const directory = path.dirname(image);
    const [parent, imageEntry] = await Promise.all([
      fs.promises.stat(directory),
      fs.promises.lstat(image),
      fs.promises.access(directory, fs.constants.W_OK | fs.constants.X_OK),
    ]);
    if (!imageEntry.isFile() && !imageEntry.isSymbolicLink()) return false;
    // In a sticky directory only the directory owner, entry owner or root can replace the image.
    const uid = process.getuid?.();
    return !(parent.mode & 0o1000) || uid === 0 || uid === parent.uid || uid === imageEntry.uid;
  } catch {
    return false;
  }
}

function splitVersion(version) {
  const clean = String(version || "").replace(/^v/, "").split("+", 1)[0];
  const dash = clean.indexOf("-");
  return dash === -1
    ? [clean, ""]
    : [clean.slice(0, dash), clean.slice(dash + 1)];
}

// Semver precedence for pre-release tags: numeric identifiers compare
// numerically, numeric sorts before alphanumeric, and a longer set of equal
// leading identifiers wins (so beta.10 > beta.9 and rc.1 > rc).
function comparePrerelease(pre1, pre2) {
  const ids1 = pre1.split(".");
  const ids2 = pre2.split(".");
  for (let i = 0; i < Math.max(ids1.length, ids2.length); i++) {
    if (ids1[i] === undefined) return -1;
    if (ids2[i] === undefined) return 1;
    const num1 = /^\d+$/.test(ids1[i]);
    const num2 = /^\d+$/.test(ids2[i]);
    if (num1 && num2) {
      const diff = Number(ids1[i]) - Number(ids2[i]);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (num1 !== num2) {
      return num1 ? -1 : 1;
    } else if (ids1[i] !== ids2[i]) {
      return ids1[i] < ids2[i] ? -1 : 1;
    }
  }
  return 0;
}

function compareVersions(v1, v2) {
  const parsePart = (p) => {
    const n = parseInt(p, 10);
    return isNaN(n) ? -1 : n;
  };
  const [core1, pre1] = splitVersion(v1);
  const [core2, pre2] = splitVersion(v2);
  const p1 = core1.split(".");
  const p2 = core2.split(".");
  for (let i = 0; i < Math.max(p1.length, p2.length); i++) {
    const n1 = parsePart(p1[i] || "0");
    const n2 = parsePart(p2[i] || "0");
    if (n1 > n2) return 1;
    if (n2 > n1) return -1;
  }
  if (pre1 && !pre2) return -1;
  if (!pre1 && pre2) return 1;
  if (pre1 && pre2) return comparePrerelease(pre1, pre2);
  return 0;
}

async function checkForUpdates() {
  try {
    const { data } = await axios.get(
      `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`,
      { timeout: 10000, maxContentLength: 2 * 1024 * 1024, maxBodyLength: 2 * 1024 * 1024 },
    );
    let latestVersion = (data.tag_name || "").replace(/^v/, "");
    const currentVersion = app.getVersion();

    if (compareVersions(latestVersion, currentVersion) <= 0) {
      return { kind: "not-available", currentVersion };
    }

    const isApp = await canUpdateAppImage();
    let appImageInfo;
    if (isApp) {
      const checked = await autoUpdater.checkForUpdates();
      hasCheckedAppImageMetadata = true;
      appImageInfo = checked?.updateInfo;
      if (!appImageInfo || compareVersions(appImageInfo.version, currentVersion) <= 0) {
        return { kind: "not-available", currentVersion };
      }
      latestVersion = appImageInfo.version;
    }
    const downloadUrl = isApp ? null : data.html_url || RELEASE_PAGE;

    return {
      kind: "available",
      currentVersion,
      downloadUrl,
      updateInfo: {
        version: latestVersion,
        releaseNotes: appImageInfo ? normalizeReleaseNotes(appImageInfo.releaseNotes) : data.body || "",
        releaseDate: appImageInfo?.releaseDate || data.published_at,
        downloadUrl,
      },
    };
  } catch (err) {
    return {
      kind: "error",
      currentVersion: app.getVersion(),
      message: err.message,
    };
  }
}

async function ensureAppImageUpdateChecked() {
  if (hasCheckedAppImageMetadata) return;
  await autoUpdater.checkForUpdates();
  hasCheckedAppImageMetadata = true;
}

function normalizeReleaseNotes(notes) {
  return Array.isArray(notes)
    ? notes
        .filter((n) => n !== null && n !== undefined)
        .map((n) => (typeof n === "string" ? n : String(n.note || "")))
        .filter(Boolean)
        .join("\n")
    : String(notes || "");
}

function broadcastUpdaterEvent(channel, payload) {
  const targets = [];
  if (primaryWindow && !primaryWindow.isDestroyed()) {
    targets.push(primaryWindow);
  }
  if (BrowserWindow && typeof BrowserWindow.getAllWindows === "function") {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win && !win.isDestroyed() && !targets.includes(win)) {
        targets.push(win);
      }
    }
  }
  for (const win of targets) {
    if (payload === undefined) win.webContents.send(channel);
    else win.webContents.send(channel, payload);
  }
}

function setupAutoUpdater(mainWindow) {
  primaryWindow = mainWindow;
  if (registeredHandlers && typeof autoUpdater.removeListener === "function") {
    for (const [event, handler] of Object.entries(registeredHandlers)) {
      autoUpdater.removeListener(event, handler);
    }
  }

  // Availability is returned by checkForUpdates only after metadata is ready.
  // electron-updater emits update-available before its check promise settles.
  registeredHandlers = {
    "update-not-available": () => {
      broadcastUpdaterEvent("update-not-available");
    },
    "download-progress": (progress) => {
      broadcastUpdaterEvent("update-download-progress", {
        percent: progress.percent,
        transferred: progress.transferred,
        total: progress.total,
        bytesPerSecond: progress.bytesPerSecond,
      });
    },
    "update-downloaded": (info) => {
      broadcastUpdaterEvent("update-downloaded", {
        version: info.version,
      });
    },
    error: (err) => {
      broadcastUpdaterEvent("update-error", {
        message: err.message,
      });
    },
  };

  for (const [event, handler] of Object.entries(registeredHandlers)) {
    autoUpdater.on(event, handler);
  }
}

module.exports = {
  autoUpdater,
  setupAutoUpdater,
  checkForUpdates,
  ensureAppImageUpdateChecked,
  compareVersions,
  isSystemInstall,
  isAppImage,
  canUpdateAppImage,
};
