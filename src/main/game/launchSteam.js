const { shell } = require("electron");
const { sanitizeArg } = require("./prepareEnv");
const { waitForGameEnd, snapshotSteamGameProcessLogs, waitForSteamLogGameEnd } = require("./gameProcess");
const { spawnWithLaunchLock } = require("./processExit");
const steamPaths = require("../steamPaths");
const steamworks = require("../steamworksManager");
const { existsAsync } = require("../fileUtils");

function steamLaunchUri(args) {
  // Steam expects one quoted game command line in the URL. Backslashes in Wine
  // paths are literal except before a quote or the end of a quoted argument.
  const commandLine = args.map(arg => {
    if ([...arg].some(ch => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) throw new Error("Invalid Steam launch argument");
    const quoted = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1");
    return '"' + quoted + '"';
  }).join(" ");
  return "steam://run/221100//" + encodeURIComponent(commandLine) + "/";
}

async function launchViaSteam(ip, port, modString, extraParams, {
  modDirectory, handleGameExit, inspectGameLogs, assertCurrent = () => {},
}) {
  const gameArgs = ["-noLauncher"];
  if (ip) gameArgs.push(`-connect=${sanitizeArg(ip)}`, `-port=${Number(port || 2302)}`);
  if (modString) gameArgs.push(`-mod=${sanitizeArg(modString)}`);
  gameArgs.push(...extraParams);

  const holdLock = release => {
    const startedAt = Date.now();
    waitForGameEnd(reason => {
      release();
      if (reason !== "proc-unavailable") inspectGameLogs(startedAt);
    });
  };

  if (process.env.FLATPAK_ID || await existsAsync("/.flatpak-info")) {
    const uri = steamLaunchUri(gameArgs);
    console.log("Launching DayZ through the desktop Steam handler");
    await steamworks.lockAndDelayForLaunch();
    try {
      assertCurrent();
      const logPaths = await steamPaths.getSteamGameProcessLogPathsAsync(modDirectory);
      const logStates = await snapshotSteamGameProcessLogs(logPaths);
      const startedAt = Date.now();
      assertCurrent();
      await shell.openExternal(uri).catch(() => {
        throw new Error("Could not open DayZ with the desktop Steam handler");
      });
      waitForSteamLogGameEnd((reason) => {
        steamworks.unlockForLaunch();
        if (reason !== "proc-unavailable") inspectGameLogs(startedAt);
      }, logStates);
    } catch (error) {
      steamworks.unlockForLaunch();
      throw error;
    }
    return;
  }

  const steamArgs = ["-applaunch", "221100", ...gameArgs];
  const spawnSteam = flatpak => spawnWithLaunchLock({
    command: flatpak ? "flatpak" : "steam",
    args: flatpak ? ["run", "com.valvesoftware.Steam", ...steamArgs] : steamArgs,
    options: { stdio: "ignore", detached: true },
    label: "Steam", handleGameExit, assertCurrent, holdLock,
  });

  const flatpak = await steamPaths.usesFlatpakSteam(modDirectory);
  console.log(flatpak ? "Launching DayZ via Flatpak Steam" : "Launching DayZ via Steam");
  try {
    return await spawnSteam(flatpak);
  } catch (error) {
    if (flatpak || error.code !== "ENOENT" || !await existsAsync(steamPaths.getFlatpakSteamDir())) throw error;
    return spawnSteam(true);
  }
}

module.exports = { launchViaSteam };
