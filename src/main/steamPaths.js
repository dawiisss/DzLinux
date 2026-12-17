const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { existsAsync } = require("./fileUtils");

function getFlatpakSteamDir() {
  return path.join(
    os.homedir(),
    ".var",
    "app",
    "com.valvesoftware.Steam",
    ".local",
    "share",
    "Steam",
  );
}

function getSteamDirCandidates() {
  const home = os.homedir();
  return [
    path.join(home, ".steam", "steam"),
    path.join(home, ".local", "share", "Steam"),
    getFlatpakSteamDir(),
  ];
}

let cachedSteamInstallPath = null;
let cachedDayzWorkshopFolder = null;

async function getSteamInstallPathAsync() {
  if (cachedSteamInstallPath !== null) {
    return cachedSteamInstallPath;
  }
  for (const dir of getSteamDirCandidates()) {
    if (await existsAsync(dir)) {
      cachedSteamInstallPath = dir;
      return dir;
    }
  }
  return path.join(os.homedir(), ".local", "share", "Steam");
}

async function usesFlatpakSteam(modDirectory) {
  const rawFlatpakRoot = getFlatpakSteamDir();
  const flatpakRoot = await fs.promises.realpath(rawFlatpakRoot).catch(() => null);
  if (!flatpakRoot) return false;
  const roots = new Set();
  for (const candidate of getSteamDirCandidates()) {
    const root = await fs.promises.realpath(candidate).catch(() => null);
    if (root) roots.add(root);
  }
  const isFlatpak = root => root === flatpakRoot || root.startsWith(flatpakRoot + path.sep);
  if ([...roots].every(isFlatpak)) return true;

  // An empty Workshop, or one left behind after moving DayZ, is not enough
  // to identify the right client. Prefer actual game ownership for mixed installs.
  const actual = modDirectory && await fs.promises.realpath(modDirectory).catch(() => modDirectory);
  const selected = extractSteamappsDir(actual);
  const gameOwners = new Set();
  const workshopOwners = new Set();
  if (actual && isFlatpak(actual)) workshopOwners.add(true);
  for (const root of roots) {
    const flatpak = isFlatpak(root);
    for (const library of await getSteamLibraryPathsAsync(root)) {
      const steamapps = await fs.promises.realpath(path.join(library, "steamapps")).catch(() => null);
      if (!steamapps) continue;
      if (steamapps === selected) workshopOwners.add(flatpak);
      if (await existsAsync(path.join(steamapps, "common", "DayZ", "DayZ_x64.exe"))) {
        gameOwners.add(flatpak);
      }
    }
  }
  if (gameOwners.size === 1) return gameOwners.has(true);
  if (workshopOwners.size === 1) return workshopOwners.has(true);
  return isFlatpak(roots.values().next().value);
}

// Enumerate every configured library, with the install root as a fallback.
async function getSteamLibraryPathsAsync(steamRoot = null) {
  const steamPath = steamRoot || await getSteamInstallPathAsync();
  const libraries = [];
  try {
    const content = await fs.promises.readFile(
      path.join(steamPath, "steamapps", "libraryfolders.vdf"), "utf8",
    );
    for (const match of content.matchAll(/"path"\s+"([^"]+)"/g)) {
      libraries.push(match[1].replace(/\\\\/g, "\\"));
    }
  } catch (err) {
    if (err.code !== "ENOENT") console.warn("Could not read Steam libraries:", err.message);
  }
  return [...new Set([...libraries, steamPath])];
}

async function findDayzWorkshopFolderAsync() {
  if (cachedDayzWorkshopFolder !== null) {
    return cachedDayzWorkshopFolder;
  }
  for (const library of await getSteamLibraryPathsAsync()) {
    const workshopPath = path.join(library, "steamapps", "workshop", "content", "221100");
    if (await existsAsync(workshopPath)) {
      cachedDayzWorkshopFolder = workshopPath;
      return workshopPath;
    }
  }
  return "";
}

function extractSteamappsDir(modDirectory) {
  if (typeof modDirectory !== "string" || !modDirectory) return "";
  const normalized = path.normalize(modDirectory);
  const parts = normalized.split(path.sep);
  const idx = parts.findIndex((seg) => seg.toLowerCase() === "steamapps");
  if (idx === -1) return "";
  const rootPrefix = normalized.startsWith(path.sep) ? path.sep : "";
  return rootPrefix + path.join(...parts.slice(rootPrefix ? 1 : 0, idx + 1));
}

async function findDayzSteamappsFolderAsync(modDirectory) {
  const fromModDir = extractSteamappsDir(modDirectory);
  if (fromModDir) {
    const dayzExe = path.join(fromModDir, "common", "DayZ", "DayZ_x64.exe");
    if (await existsAsync(dayzExe)) {
      return fromModDir;
    }
  }

  for (const library of await getSteamLibraryPathsAsync()) {
    const candidate = path.join(library, "steamapps");
    if (await existsAsync(path.join(candidate, "common", "DayZ", "DayZ_x64.exe"))) {
      return candidate;
    }
  }

  // Fallback: if modDirectory has a steamapps segment, return that even if dayzExe wasn't verified
  if (fromModDir) {
    return fromModDir;
  }

  return "";
}

function getDayzLogsPathForRoot(steamDir) {
  return path.join(
    steamDir,
    "steamapps",
    "compatdata",
    "221100",
    "pfx",
    "drive_c",
    "users",
    "steamuser",
    "AppData",
    "Local",
    "DayZ",
  );
}

async function getDayzLogsCandidatePathsAsync() {
  const libraries = await getSteamLibraryPathsAsync();
  const roots = [...new Set([...libraries, ...getSteamDirCandidates()])];
  return roots.map(getDayzLogsPathForRoot);
}

async function getSteamGameProcessLogPathsAsync(modDirectory) {
  const rawFlatpakRoot = getFlatpakSteamDir();
  const preferFlatpak = await usesFlatpakSteam(modDirectory);
  const candidates = getSteamDirCandidates();
  const ordered = preferFlatpak
    ? [rawFlatpakRoot, ...candidates.filter((dir) => dir !== rawFlatpakRoot)]
    : [...candidates.filter((dir) => dir !== rawFlatpakRoot), rawFlatpakRoot];
  const seenRoots = new Set();
  const logPaths = [];
  for (const dir of ordered) {
    if (!await existsAsync(dir)) continue;
    const real = await fs.promises.realpath(dir).catch(() => dir);
    if (seenRoots.has(real)) continue;
    seenRoots.add(real);
    logPaths.push(path.join(dir, "logs", "gameprocess_log.txt"));
  }
  if (!logPaths.length) {
    const defaultRoot = await getSteamInstallPathAsync();
    logPaths.push(path.join(defaultRoot, "logs", "gameprocess_log.txt"));
  }
  return logPaths;
}

module.exports = {
  getFlatpakSteamDir,
  getSteamDirCandidates,
  getSteamInstallPathAsync,
  usesFlatpakSteam,
  getSteamLibraryPathsAsync,
  findDayzWorkshopFolderAsync,
  findDayzSteamappsFolderAsync,
  getDayzLogsCandidatePathsAsync,
  getSteamGameProcessLogPathsAsync,
  _clearCache: () => {
    cachedSteamInstallPath = null;
    cachedDayzWorkshopFolder = null;
  },
};
