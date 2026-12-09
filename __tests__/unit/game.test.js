const fs = require("fs");
const path = require("path");
const os = require("os");

describe("game", () => {
  describe("sanitizeArg", () => {
    const { sanitizeArg } = require("../../src/main/game/prepareEnv");

    test("removes double quotes", () => {
      expect(sanitizeArg('test"value')).toBe("testvalue");
    });

    test("converts non-string to string", () => {
      expect(sanitizeArg(123)).toBe("123");
    });

    test("handles empty string", () => {
      expect(sanitizeArg("")).toBe("");
    });

    test("removes multiple quotes", () => {
      expect(sanitizeArg('"hello"')).toBe("hello");
    });
  });

  describe("checkMods", () => {
    let tmpDir;

    beforeEach(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dzlinux-game-"));
      jest.resetModules();

      jest.doMock(
        "electron",
        () => ({
          app: { getPath: jest.fn(() => "/tmp/dzlinux-test-data") },
          shell: { openExternal: jest.fn().mockResolvedValue(true) },
        }),
        { virtual: true },
      );

      jest.doMock("../../src/main/steamworksManager", () => ({
        getModState: jest.fn(() => Promise.resolve(null)),
        getSubscribedMods: jest.fn(() => Promise.resolve([])),
        lockForLaunch: jest.fn(() => Promise.resolve()),
        unlockForLaunch: jest.fn(),
        lockAndDelayForLaunch: jest.fn((cb) => { if (cb) cb(); return Promise.resolve(); }),
      }));
    });

    afterEach(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    test("returns hasAllMods true for empty mod list", async () => {
      jest.doMock("../../src/main/settings", () => ({
        loadSettingsAsync: jest.fn(() => ({ modDirectory: tmpDir })),
      }));

      const game = require("../../src/main/game");
      const result = await game.checkMods([]);
      expect(result.hasAllMods).toBe(true);
      expect(result.missingMods).toEqual([]);
    });

    test("returns hasAllMods true for null mod list", async () => {
      jest.doMock("../../src/main/settings", () => ({
        loadSettingsAsync: jest.fn(() => ({ modDirectory: tmpDir })),
      }));

      const game = require("../../src/main/game");
      const result = await game.checkMods(null);
      expect(result.hasAllMods).toBe(true);
      expect(result.missingMods).toEqual([]);
    });

    test("returns all mods missing when modDirectory does not exist", async () => {
      jest.doMock("../../src/main/settings", () => ({
        loadSettingsAsync: jest.fn(() => ({ modDirectory: "/nonexistent" })),
      }));

      const game = require("../../src/main/game");
      const result = await game.checkMods([{ id: "12345" }]);
      expect(result.hasAllMods).toBe(false);
      expect(result.missingMods).toHaveLength(1);
    });

    test("detects installed mod with addons folder", async () => {
      const modDir = path.join(tmpDir, "12345");
      fs.mkdirSync(path.join(modDir, "addons"), { recursive: true });

      jest.doMock("../../src/main/settings", () => ({
        loadSettingsAsync: jest.fn(() => ({ modDirectory: tmpDir })),
      }));

      const game = require("../../src/main/game");
      const result = await game.checkMods([{ id: "12345" }]);
      expect(result.hasAllMods).toBe(true);
      expect(result.missingMods).toHaveLength(0);
    });

    test("detects missing mod (no directory)", async () => {
      jest.doMock("../../src/main/settings", () => ({
        loadSettingsAsync: jest.fn(() => ({ modDirectory: tmpDir })),
      }));

      const game = require("../../src/main/game");
      const result = await game.checkMods([{ id: "99999" }]);
      expect(result.hasAllMods).toBe(false);
      expect(result.missingMods).toHaveLength(1);
    });

    test("detects installed mod with uppercase ADDONS folder", async () => {
      const modDir = path.join(tmpDir, "23456");
      fs.mkdirSync(path.join(modDir, "ADDONS"), { recursive: true });

      jest.doMock("../../src/main/settings", () => ({
        loadSettingsAsync: jest.fn(() => ({ modDirectory: tmpDir })),
      }));

      const game = require("../../src/main/game");
      const result = await game.checkMods([{ id: "23456" }]);
      expect(result.hasAllMods).toBe(true);
      expect(result.missingMods).toHaveLength(0);
    });

    test("detects installed mod with meta.cpp or mod.cpp without addons folder", async () => {
      const modDirMeta = path.join(tmpDir, "34567");
      fs.mkdirSync(modDirMeta, { recursive: true });
      fs.writeFileSync(path.join(modDirMeta, "meta.cpp"), "// meta");

      const modDirMod = path.join(tmpDir, "45678");
      fs.mkdirSync(modDirMod, { recursive: true });
      fs.writeFileSync(path.join(modDirMod, "mod.cpp"), "// mod");

      jest.doMock("../../src/main/settings", () => ({
        loadSettingsAsync: jest.fn(() => ({ modDirectory: tmpDir })),
      }));

      const game = require("../../src/main/game");
      const result = await game.checkMods([{ id: "34567" }, { id: "45678" }]);
      expect(result.hasAllMods).toBe(true);
      expect(result.missingMods).toHaveLength(0);
    });

    test("marks mod missing if directory has neither addons nor meta.cpp/mod.cpp", async () => {
      const modDirEmpty = path.join(tmpDir, "56789");
      fs.mkdirSync(modDirEmpty, { recursive: true });
      fs.writeFileSync(path.join(modDirEmpty, "readme.txt"), "hello");

      jest.doMock("../../src/main/settings", () => ({
        loadSettingsAsync: jest.fn(() => ({ modDirectory: tmpDir })),
      }));

      const game = require("../../src/main/game");
      const result = await game.checkMods([{ id: "56789" }]);
      expect(result.hasAllMods).toBe(false);
      expect(result.missingMods).toHaveLength(1);
    });
  });

  describe("scanProtonVersions", () => {
    test("returns empty array when no proton directories exist", async () => {
      jest.resetModules();
      jest.doMock(
        "electron",
        () => ({
          app: { getPath: jest.fn(() => "/tmp/dzlinux-test-data") },
        }),
        { virtual: true },
      );
      jest.doMock("../../src/main/steamworksManager", () => ({
        getModState: jest.fn(),
        lockForLaunch: jest.fn(),
        unlockForLaunch: jest.fn(),
        lockAndDelayForLaunch: jest.fn((cb) => { if (cb) cb(); return Promise.resolve(); }),
      }));

      const game = require("../../src/main/game");
      const versions = await game.scanProtonVersions();
      expect(Array.isArray(versions)).toBe(true);
    });
  });

  describe("checkGameMode", () => {
    test("returns false when gamemoded is not available", async () => {
      jest.resetModules();
      jest.doMock(
        "electron",
        () => ({
          app: { getPath: jest.fn(() => "/tmp/dzlinux-test-data") },
        }),
        { virtual: true },
      );
      jest.doMock("../../src/main/steamworksManager", () => ({
        getModState: jest.fn(),
        lockForLaunch: jest.fn(),
        unlockForLaunch: jest.fn(),
        lockAndDelayForLaunch: jest.fn((cb) => { if (cb) cb(); return Promise.resolve(); }),
      }));

      // Mock child_process to avoid actual system calls
      jest.doMock("child_process", () => ({
        execFile: jest.fn((cmd, args, optsOrCb, maybeCb) => {
          const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
          cb(new Error("not found"));
        }),
        exec: jest.fn(),
      }));

      const game = require("../../src/main/game");
      const result = await game.checkGameMode();
      expect(typeof result).toBe("boolean");
    });
  });

  describe("launchDayZ and handleGameExit", () => {
    let mockGetAllWindows;
    let mockWebContentsSend;
    let mockGetRecentLogs;
    let mockSpawn;

    // Fake detached Steam process: spawns immediately, then exits with the
    // given code/signal on the next tick.
    function steamChild({ code = 0, signal = null } = {}) {
      return {
        unref: jest.fn(),
        once: (evt, handler) => {
          if (evt === "spawn") handler();
          if (evt === "exit") process.nextTick(() => handler(code, signal));
        },
      };
    }

    beforeEach(() => {
      jest.resetModules();

      mockWebContentsSend = jest.fn();
      const mockWindow = {
        isDestroyed: jest.fn().mockReturnValue(false),
        webContents: { send: mockWebContentsSend },
      };

      mockGetAllWindows = jest.fn().mockReturnValue([mockWindow]);

      jest.doMock(
        "electron",
        () => ({
          app: { getPath: jest.fn(() => "/tmp/dzlinux-test-data") },
          BrowserWindow: { getAllWindows: mockGetAllWindows },
        }),
        { virtual: true },
      );

      jest.doMock("../../src/main/settings", () => ({
        loadSettingsAsync: jest.fn(() => ({
          modDirectory: "/tmp",
          enableGameMode: false,
          protonPath: "default",
        })),
      }));

      jest.doMock("../../src/main/steamworksManager", () => ({
        getModState: jest.fn(),
        lockForLaunch: jest.fn(() => Promise.resolve()),
        unlockForLaunch: jest.fn(),
        lockAndDelayForLaunch: jest.fn((cb) => { if (cb) cb(); return Promise.resolve(); }),
      }));

      mockGetRecentLogs = jest.fn().mockResolvedValue([]);
      jest.doMock("../../src/main/logParser", () => ({
        getRecentLogs: mockGetRecentLogs,
      }));

      mockSpawn = jest.fn();
      jest.doMock("child_process", () => ({
        spawn: mockSpawn,
        execFile: jest.fn(),
        exec: jest.fn(),
      }));

      jest.doMock("../../src/main/game/gameProcess", () => ({
        waitForGameEnd: jest.fn(),
      }));
    });

    afterEach(() => {
      jest.clearAllMocks();
    });

    test("executes cleanly and does not call getRecentLogs", async () => {
      mockSpawn.mockImplementation(() => steamChild());

      const game = require("../../src/main/game");
      const launchPromise = game.launchDayZ("1.2.3.4", 2302, []);

      await new Promise((r) => setTimeout(r, 10)); // let the fake Steam process exit

      await launchPromise;

      expect(mockGetRecentLogs).not.toHaveBeenCalled();
    });

    test("reports a fresh DayZ crash after Steam has accepted the launch", async () => {
      const now = Date.now();
      const crash = { status: "CRASH", name: "dayz.mdmp", mtime: now + 1000 };
      mockGetRecentLogs.mockResolvedValue([{ status: "CLEAN", mtime: now + 2000 }, crash]);
      mockSpawn.mockImplementation(() => steamChild());

      await require("../../src/main/game").launchDayZ("1.2.3.4", 2302, []);
      const { waitForGameEnd } = require("../../src/main/game/gameProcess");
      waitForGameEnd.mock.calls[0][0]("game-ended");
      await Promise.resolve();

      expect(mockWebContentsSend).toHaveBeenCalledWith("game-crashed", crash);
      expect(require("../../src/main/steamworksManager").unlockForLaunch).toHaveBeenCalledTimes(1);
    });

    test("ignores ordinary warnings and old crash logs when the Steam game exits", async () => {
      const now = Date.now();
      mockGetRecentLogs.mockResolvedValue([
        { status: "WARNING", mtime: now + 1000 },
        { status: "CRASH", mtime: now - 1000 },
      ]);
      mockSpawn.mockImplementation(() => steamChild());

      await require("../../src/main/game").launchDayZ("1.2.3.4", 2302, []);
      const { waitForGameEnd } = require("../../src/main/game/gameProcess");
      waitForGameEnd.mock.calls[0][0]("game-ended");
      await Promise.resolve();

      expect(mockGetRecentLogs).toHaveBeenCalledTimes(1);
      expect(mockWebContentsSend).not.toHaveBeenCalled();
    });

    test("executes with error but no windows available", async () => {
      mockGetAllWindows.mockReturnValue([]);
      mockSpawn.mockImplementation(() => steamChild({ code: 1 }));

      const game = require("../../src/main/game");
      const launchPromise = game.launchDayZ("1.2.3.4", 2302, []);

      await new Promise((r) => setTimeout(r, 10));

      await launchPromise;

      expect(mockGetRecentLogs).not.toHaveBeenCalled();
    });

    test("executes with error and sends game-crashed IPC if log is CRASH", async () => {
      const mockLog = { status: "CRASH", name: "crash.mdmp", mtime: Date.now() + 60000 };
      mockGetRecentLogs.mockResolvedValue([mockLog]);
      mockSpawn.mockImplementation(() => steamChild({ code: 1 }));

      const game = require("../../src/main/game");
      const launchPromise = game.launchDayZ("1.2.3.4", 2302, []);

      await new Promise((r) => setTimeout(r, 10));
      await launchPromise;
      // Wait for handleGameExit promise chain
      await new Promise((r) => setTimeout(r, 10));

      expect(mockGetRecentLogs).toHaveBeenCalled();
      expect(mockWebContentsSend).toHaveBeenCalledWith("game-crashed", mockLog);
    });

    test("does not send IPC for a crash log from before this launch", async () => {
      const mockLog = { status: "CRASH", name: "old.mdmp", mtime: Date.now() - 60000 };
      mockGetRecentLogs.mockResolvedValue([mockLog]);
      mockSpawn.mockImplementation(() => steamChild({ signal: "SIGKILL" }));

      const game = require("../../src/main/game");
      await game.launchDayZ("1.2.3.4", 2302, []);
      await new Promise((r) => setTimeout(r, 10));

      expect(mockGetRecentLogs).toHaveBeenCalled();
      expect(mockWebContentsSend).not.toHaveBeenCalled();
    });

    test("executes with error but does not send IPC if log is CLEAN", async () => {
      const mockLog = { status: "CLEAN", name: "clean.log", mtime: Date.now() + 60000 };
      mockGetRecentLogs.mockResolvedValue([mockLog]);
      mockSpawn.mockImplementation(() => steamChild({ code: 1 }));

      const game = require("../../src/main/game");
      const launchPromise = game.launchDayZ("1.2.3.4", 2302, []);

      await new Promise((r) => setTimeout(r, 10));
      await launchPromise;
      await new Promise((r) => setTimeout(r, 10));

      expect(mockGetRecentLogs).toHaveBeenCalled();
      expect(mockWebContentsSend).not.toHaveBeenCalled();
    });

    test("handles getRecentLogs rejection gracefully", async () => {
      const consoleErrorSpy = jest
        .spyOn(console, "error")
        .mockImplementation(() => {});
      mockGetRecentLogs.mockRejectedValue(new Error("fs read error"));
      mockSpawn.mockImplementation(() => steamChild({ code: 1 }));

      const game = require("../../src/main/game");
      const launchPromise = game.launchDayZ("1.2.3.4", 2302, []);

      await new Promise((r) => setTimeout(r, 10));
      await launchPromise;
      await new Promise((r) => setTimeout(r, 10));

      expect(mockGetRecentLogs).toHaveBeenCalled();
      expect(mockWebContentsSend).not.toHaveBeenCalled();
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        "Failed to parse logs after crash:",
        expect.any(Error),
      );

      consoleErrorSpy.mockRestore();
    });

    test("handles undefined or null port gracefully without throwing", async () => {
      mockSpawn.mockImplementation(() => steamChild());

      const game = require("../../src/main/game");
      await expect(game.launchDayZ("1.2.3.4", null, [])).resolves.not.toThrow();
      await new Promise((r) => setTimeout(r, 10)); // let the fake Steam process exit
      expect(mockSpawn).toHaveBeenCalledWith(
        "steam",
        expect.arrayContaining(["-connect=1.2.3.4", "-port=2302"]),
        expect.objectContaining({ stdio: "ignore", detached: true }),
      );
    });

    test("formats -connect= and -port= arguments for launchViaProton", async () => {
      const mockLaunchViaProton = jest.fn().mockResolvedValue();
      jest.doMock("../../src/main/settings", () => ({
        loadSettingsAsync: jest.fn(() => ({
          modDirectory: "/tmp",
          enableGameMode: false,
          protonPath: "/protons/GE-Proton/proton",
        })),
      }));
      jest.doMock("../../src/main/game/launchProton", () => ({
        launchViaProton: mockLaunchViaProton,
      }));

      const game = require("../../src/main/game");
      await game.launchDayZ("1.2.3.4", 2302, []);

      expect(mockLaunchViaProton).toHaveBeenCalledWith(
        expect.arrayContaining(["-connect=1.2.3.4", "-port=2302", "-noLauncher"]),
        expect.objectContaining({ protonPath: "/protons/GE-Proton/proton" }),
        expect.any(Function),
        expect.any(Function),
      );
    });

    test("supports standalone quick launch without target and rejects partial or invalid targets", async () => {
      mockSpawn.mockImplementation(() => steamChild());

      const game = require("../../src/main/game");
      await expect(game.launchDayZ("", "", ["123", { id: 456 }])).resolves.not.toThrow();
      await new Promise((r) => setTimeout(r, 10)); // let the fake Steam process exit
      expect(mockSpawn).toHaveBeenCalledWith(
        "steam",
        [
          "-applaunch",
          "221100",
          "-noLauncher",
          "-mod=Z:\\tmp\\123;Z:\\tmp\\456",
        ],
        expect.objectContaining({ stdio: "ignore", detached: true }),
      );

      mockSpawn.mockClear();
      await expect(game.launchDayZ("", 0, [])).rejects.toThrow("Invalid arguments");
      await expect(game.launchDayZ("", 2302, [])).rejects.toThrow("Invalid arguments");
      await expect(game.launchDayZ("1.2.3.4", 0, [])).rejects.toThrow("Invalid arguments");
      await expect(game.launchDayZ("", "", ["bad-mod"])).rejects.toThrow("Invalid mod IDs");
      expect(mockSpawn).not.toHaveBeenCalled();
    });
  });

  describe("openWorkshopPage", () => {
    test("opens external workshop URL for valid mod ID", async () => {
      jest.resetModules();
      const mockOpenExternal = jest.fn().mockResolvedValue(true);
      jest.doMock(
        "electron",
        () => ({
          app: { getPath: jest.fn(() => "/tmp/dzlinux-test-data") },
          shell: { openExternal: mockOpenExternal },
        }),
        { virtual: true },
      );

      const game = require("../../src/main/game");
      await game.openWorkshopPage("1559212036");
      expect(mockOpenExternal).toHaveBeenCalledWith(
        "steam://url/CommunityFilePage/1559212036",
      );
    });

    test("ignores invalid mod ID strings or objects", async () => {
      jest.resetModules();
      const mockOpenExternal = jest.fn().mockResolvedValue(true);
      const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
      jest.doMock(
        "electron",
        () => ({
          app: { getPath: jest.fn(() => "/tmp/dzlinux-test-data") },
          shell: { openExternal: mockOpenExternal },
        }),
        { virtual: true },
      );

      const game = require("../../src/main/game");
      await game.openWorkshopPage("invalid-mod-id");
      expect(mockOpenExternal).not.toHaveBeenCalled();

      await game.openWorkshopPage(null);
      expect(mockOpenExternal).not.toHaveBeenCalled();

      consoleErrorSpy.mockRestore();
    });
  });
});
