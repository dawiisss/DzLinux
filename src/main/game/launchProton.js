const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { existsAsync } = require("../fileUtils");
const { configureDxvk } = require("./configDxvk");
const { buildEnvironment } = require("./prepareEnv");
const { spawnWithLaunchLock } = require("./processExit");
const { protonCommand } = require("./launchWrappers");
const steamPaths = require("../steamPaths");

let cachedProtonVersions = null;

async function scanProtonVersions(refresh = false) {
  if (refresh) cachedProtonVersions = null;
  if (cachedProtonVersions !== null) {
    return [...cachedProtonVersions];
  }
  const versions = [];
  const searchPaths = [
    path.join(os.homedir(), ".local", "share", "Steam", "compatibilitytools.d"),
    path.join(os.homedir(), ".steam", "steam", "compatibilitytools.d"),
    path.join(os.homedir(), ".local", "share", "Steam", "steamapps", "common"),
    path.join(os.homedir(), ".steam", "steam", "steamapps", "common"),
    path.join(
      os.homedir(),
      ".var",
      "app",
      "com.valvesoftware.Steam",
      ".local",
      "share",
      "Steam",
      "compatibilitytools.d",
    ),
    path.join(
      os.homedir(),
      ".var",
      "app",
      "com.valvesoftware.Steam",
      ".local",
      "share",
      "Steam",
      "steamapps",
      "common",
    ),
    "/usr/share/steam/compatibilitytools.d",
    ...(await steamPaths.getSteamLibraryPathsAsync()).map(
      library => path.join(library, "steamapps", "common"),
    ),
  ];

  for (const sp of new Set(searchPaths)) {
    const exists = await fs.promises
      .access(sp)
      .then(() => true)
      .catch(() => false);
    if (!exists) continue;
    try {
      const items = await fs.promises.readdir(sp);
      for (const item of items) {
        if (item.toLowerCase().includes("proton")) {
          const fullPath = path.join(sp, item);
          let stat;
          try {
            stat = await fs.promises.stat(fullPath);
          } catch {
            continue;
          }
          if (stat.isDirectory()) {
            const protonExe = path.join(fullPath, "proton");
            const exeExists = await fs.promises
              .access(protonExe)
              .then(() => true)
              .catch(() => false);
            if (exeExists) {
              versions.push({
                name: item,
                path: protonExe,
              });
            }
          }
        }
      }
    } catch (e) {
      console.error(`Failed to scan ${sp}`, e);
    }
  }

  const unique = [];
  const names = new Set();
  for (const v of versions) {
    if (!names.has(v.name)) {
      names.add(v.name);
      unique.push(v);
    }
  }

  cachedProtonVersions = unique;
  return unique;
}

async function verifyProtonPath(selectedPath) {
  if (typeof selectedPath !== "string" || !path.isAbsolute(selectedPath)) return false;
  try {
    let versions = await scanProtonVersions();
    if (!versions.some((version) => version.path === selectedPath)) {
      versions = await scanProtonVersions(true);
      if (!versions.some((version) => version.path === selectedPath)) return false;
    }
    const executable = await fs.promises.realpath(selectedPath);
    await fs.promises.access(executable, fs.constants.X_OK);
    return (await fs.promises.stat(executable)).isFile();
  } catch {
    return false;
  }
}

async function launchViaProton(args, settings, handleGameExit, assertCurrent = () => {}) {
  if (!settings.protonPath || typeof settings.protonPath !== "string") {
    throw new Error(
      "No Proton path configured. Set a custom Proton version in Settings.",
    );
  }

  if (!(await existsAsync(settings.protonPath))) {
    throw new Error(`Proton executable not found at: ${settings.protonPath}`);
  }

  if (!(await verifyProtonPath(settings.protonPath))) {
    throw new Error(
      `Configured Proton path is not a recognized Proton installation: ${settings.protonPath}`,
    );
  }

  const steamappsPath = await steamPaths.findDayzSteamappsFolderAsync(
    settings.modDirectory,
  );

  const compatDataPath = steamappsPath
    ? path.join(steamappsPath, "compatdata", "221100")
    : "";
  const dayzExe = steamappsPath
    ? path.join(steamappsPath, "common", "DayZ", "DayZ_x64.exe")
    : "";

  if (!(await existsAsync(dayzExe))) {
    throw new Error(
      "Cannot find DayZ_x64.exe for direct Proton launch. Ensure your Steam library and Workshop mod paths are correct.",
    );
  }

  const appidFile = path.join(
    steamappsPath,
    "common",
    "DayZ",
    "steam_appid.txt",
  );
  try {
    await fs.promises.writeFile(appidFile, "221100", "utf8");
  } catch (e) {
    console.error("Failed to write steam_appid.txt", e);
  }

  const env = await buildEnvironment(settings, compatDataPath);
  configureDxvk(settings, env);

  const commandLine = await protonCommand(settings, env, ["waitforexitandrun", dayzExe, ...args]);
  console.log("Starting DayZ with custom Proton");

  return spawnWithLaunchLock({
    command: commandLine[0],
    args: commandLine.slice(1),
    options: { env, stdio: "ignore" },
    label: "Proton",
    handleGameExit,
    assertCurrent,
  });
}

module.exports = {
  scanProtonVersions,
  launchViaProton,
  verifyProtonPath,
  _clearCache: () => {
    cachedProtonVersions = null;
  },
};
