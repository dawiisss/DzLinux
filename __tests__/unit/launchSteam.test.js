jest.mock("electron", () => ({ shell: { openExternal: jest.fn() } }), { virtual: true });
jest.mock("../../src/main/game/processExit", () => ({ spawnWithLaunchLock: jest.fn() }));
jest.mock("../../src/main/game/gameProcess", () => ({
  waitForGameEnd: jest.fn(),
  snapshotSteamGameProcessLogs: jest.fn(),
  waitForSteamLogGameEnd: jest.fn(),
}));
jest.mock("../../src/main/steamworksManager", () => ({ lockAndDelayForLaunch: jest.fn(), unlockForLaunch: jest.fn() }));
jest.mock("../../src/main/steamPaths", () => ({
  usesFlatpakSteam: jest.fn(),
  getFlatpakSteamDir: () => "/steam-flatpak",
  getSteamGameProcessLogPathsAsync: jest.fn(),
}));
jest.mock("../../src/main/fileUtils", () => ({ existsAsync: jest.fn() }));

const { launchViaSteam } = require("../../src/main/game/launchSteam");
const { spawnWithLaunchLock } = require("../../src/main/game/processExit");
const { waitForGameEnd, snapshotSteamGameProcessLogs, waitForSteamLogGameEnd } = require("../../src/main/game/gameProcess");
const { shell } = require("electron");
const steamworks = require("../../src/main/steamworksManager");
const { usesFlatpakSteam, getSteamGameProcessLogPathsAsync } = require("../../src/main/steamPaths");
const { existsAsync } = require("../../src/main/fileUtils");
const originalFlatpak = process.env.FLATPAK_ID;
const mods = "Z:\\Steam Library\\workshop\\42";
const gameArgs = ["-noLauncher", "-connect=::1", "-port=2302", `-mod=${mods}`, "-name=Test Player", "-password=fixture-value"];
let options;
let log;

function launch() {
  return launchViaSteam("::1", 2302, mods, gameArgs.slice(-2), options);
}

beforeEach(() => {
  jest.resetAllMocks();
  delete process.env.FLATPAK_ID;
  options = { modDirectory: "/workshop", handleGameExit: jest.fn(), inspectGameLogs: jest.fn(), assertCurrent: jest.fn() };
  existsAsync.mockResolvedValue(false);
  usesFlatpakSteam.mockResolvedValue(false);
  getSteamGameProcessLogPathsAsync.mockResolvedValue(["/steam-flatpak/logs/gameprocess_log.txt"]);
  snapshotSteamGameProcessLogs.mockResolvedValue([{ path: "/steam-flatpak/logs/gameprocess_log.txt", offset: 120, remainder: "" }]);
  shell.openExternal.mockResolvedValue();
  log = jest.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  if (originalFlatpak === undefined) delete process.env.FLATPAK_ID;
  else process.env.FLATPAK_ID = originalFlatpak;
  log.mockRestore();
});

test("launches a Flatpak Steam library with the original argument boundaries", async () => {
  usesFlatpakSteam.mockResolvedValue(true);
  await launch();
  expect(usesFlatpakSteam).toHaveBeenCalledWith(options.modDirectory);
  expect(spawnWithLaunchLock).toHaveBeenCalledWith(expect.objectContaining({
    command: "flatpak", args: ["run", "com.valvesoftware.Steam", "-applaunch", "221100", ...gameArgs],
  }));
  expect(JSON.stringify(log.mock.calls)).not.toContain("fixture-value");
});

test("uses the installed Flatpak client if the native Steam executable is missing", async () => {
  existsAsync.mockImplementation(async file => file === "/steam-flatpak");
  spawnWithLaunchLock.mockRejectedValueOnce(Object.assign(new Error("Steam missing"), { code: "ENOENT" }));
  await launch();
  expect(spawnWithLaunchLock.mock.calls.map(([options]) => options.command)).toEqual(["steam", "flatpak"]);
});

test("a sandboxed launcher snapshots Steam logs before URI handoff and holds the lock via gameprocess_log.txt", async () => {
  process.env.FLATPAK_ID = "com.dawiisss.dzlinux";
  await launch();
  const [uri] = shell.openExternal.mock.calls[0];
  const commandLine = decodeURIComponent(uri.match(/^steam:\/\/run\/221100\/\/(.*)\/$/)[1]);
  expect(commandLine).toBe(gameArgs.map(arg => '"' + arg + '"').join(" "));
  expect(spawnWithLaunchLock).not.toHaveBeenCalled();
  expect(waitForGameEnd).not.toHaveBeenCalled();
  expect(options.assertCurrent).toHaveBeenCalled();
  expect(getSteamGameProcessLogPathsAsync).toHaveBeenCalledWith(options.modDirectory);
  expect(snapshotSteamGameProcessLogs).toHaveBeenCalledWith(["/steam-flatpak/logs/gameprocess_log.txt"]);
  expect(snapshotSteamGameProcessLogs.mock.invocationCallOrder[0]).toBeLessThan(shell.openExternal.mock.invocationCallOrder[0]);
  expect(waitForSteamLogGameEnd).toHaveBeenCalledWith(
    expect.any(Function),
    [{ path: "/steam-flatpak/logs/gameprocess_log.txt", offset: 120, remainder: "" }],
  );
  expect(steamworks.unlockForLaunch).not.toHaveBeenCalled();
  waitForSteamLogGameEnd.mock.calls[0][0]("game-ended");
  expect(steamworks.unlockForLaunch).toHaveBeenCalledTimes(1);
  expect(options.inspectGameLogs).toHaveBeenCalledWith(expect.any(Number));
  expect(JSON.stringify(log.mock.calls)).not.toContain("fixture-value");
});

test("cancellation during the log snapshot releases the lock without a desktop handoff", async () => {
  process.env.FLATPAK_ID = "com.dawiisss.dzlinux";
  let cancelled = false;
  options.assertCurrent = () => { if (cancelled) throw new Error("Connection cancelled"); };
  snapshotSteamGameProcessLogs.mockImplementationOnce(async () => {
    cancelled = true;
    return [];
  });
  await expect(launch()).rejects.toThrow("Connection cancelled");
  expect(shell.openExternal).not.toHaveBeenCalled();
  expect(waitForSteamLogGameEnd).not.toHaveBeenCalled();
  expect(steamworks.unlockForLaunch).toHaveBeenCalledTimes(1);
});

test("a rejected desktop request releases the lock and keeps the command line out of the error", async () => {
  existsAsync.mockResolvedValue(true);
  shell.openExternal.mockRejectedValue(new Error("Portal rejected URI with fixture-value"));
  await expect(launch()).rejects.toThrow(/^Could not open DayZ with the desktop Steam handler$/);
  expect(steamworks.unlockForLaunch).toHaveBeenCalledTimes(1);
  expect(waitForGameEnd).not.toHaveBeenCalled();
  expect(waitForSteamLogGameEnd).not.toHaveBeenCalled();
});
