const path = require("path");
const os = require("os");

describe("launchProton", () => {
  let mockAccess;
  let mockStat;
  let mockReaddir;
  let mockWriteFile;
  let mockSpawn;
  let mockLockAndDelay;
  let mockUnlockForLaunch;
  let mockFindDayzSteamapps;
  let mockBuildEnvironment;
  let mockConfigureDxvk;
  let launchProton;

  const home = os.homedir();
  const compatToolsDir = path.join(
    home,
    ".local",
    "share",
    "Steam",
    "compatibilitytools.d",
  );
  const compatToolsDirAlt = path.join(
    home,
    ".steam",
    "steam",
    "compatibilitytools.d",
  );

  const settings = {
    protonPath: path.join(compatToolsDir, "GE-Proton", "proton"),
    modDirectory: "/home/u/.steam/steam/steamapps/workshop/content/221100",
    launchParams: "",
    enableGameMode: false,
    mangoHudEnabled: false,
  };
  const steamappsPath = "/home/u/.steam/steam/steamapps";
  const dayzExe = path.join(steamappsPath, "common", "DayZ", "DayZ_x64.exe");
  const compatDataPath = path.join(steamappsPath, "compatdata", "221100");
  const appidFile = path.join(
    steamappsPath,
    "common",
    "DayZ",
    "steam_appid.txt",
  );

  // Fake child process: fires "spawn" (or "error" when spawnError given) on next tick.
  function makeChild(spawnError = null) {
    const listeners = {};
    return {
      once: jest.fn((event, cb) => {
        listeners[event] = cb;
        if (event === "spawn" && !spawnError) process.nextTick(cb);
        if (event === "error" && spawnError) {
          process.nextTick(() => cb(spawnError));
        }
      }),
      _triggerExit: (code) => {
        if (listeners.exit) listeners.exit(code);
      },
    };
  }

  // fs.access impl where the scanned Proton exe and DayZ exe exist
  function launchPathsExist(p) {
    if (p === compatToolsDir || p === settings.protonPath || p === dayzExe || p.startsWith("/usr/bin/")) {
      return Promise.resolve();
    }
    return Promise.reject(new Error("ENOENT"));
  }

  beforeEach(() => {
    jest.resetModules();

    mockAccess = jest.fn().mockRejectedValue(new Error("ENOENT"));
    mockStat = jest.fn().mockImplementation((p) =>
      Promise.resolve({
        isDirectory: () => p !== settings.protonPath,
        isFile: () => p === settings.protonPath || p.startsWith("/usr/bin/"),
      }),
    );
    mockReaddir = jest.fn().mockImplementation((dir) => {
      if (dir === compatToolsDir) return Promise.resolve(["GE-Proton"]);
      return Promise.resolve([]);
    });
    mockWriteFile = jest.fn().mockResolvedValue();
    mockSpawn = jest.fn().mockImplementation(() => makeChild());
    mockLockAndDelay = jest.fn().mockResolvedValue();
    mockUnlockForLaunch = jest.fn();
    mockFindDayzSteamapps = jest.fn().mockImplementation((modDir) => {
      if (modDir && modDir.includes("steamapps")) {
        return Promise.resolve(modDir.split("steamapps")[0] + "steamapps");
      }
      return Promise.resolve("");
    });
    mockBuildEnvironment = jest.fn().mockResolvedValue({ MOCK_ENV: "1" });
    mockConfigureDxvk = jest.fn().mockResolvedValue();

    jest.doMock("fs", () => ({
      constants: { X_OK: 1 },
      promises: {
        access: mockAccess,
        stat: mockStat,
        readdir: mockReaddir,
        writeFile: mockWriteFile,
        realpath: async file => file,
      },
    }));
    jest.doMock("child_process", () => ({ spawn: mockSpawn }));
    jest.doMock("../../src/main/steamworksManager", () => ({
      lockAndDelayForLaunch: mockLockAndDelay,
      unlockForLaunch: mockUnlockForLaunch,
    }));
    jest.doMock("../../src/main/steamPaths", () => ({
      findDayzSteamappsFolderAsync: mockFindDayzSteamapps,
      getSteamLibraryPathsAsync: jest.fn().mockResolvedValue([]),
    }));
    jest.doMock("../../src/main/game/prepareEnv", () => ({
      ...jest.requireActual("../../src/main/game/prepareEnv"),
      buildEnvironment: mockBuildEnvironment,
    }));
    jest.doMock("../../src/main/game/configDxvk", () => ({
      configureDxvk: mockConfigureDxvk,
    }));

    launchProton = require("../../src/main/game/launchProton");
    launchProton._clearCache();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe("scanProtonVersions", () => {
    test("verifies an executable discovered in a secondary Steam library", async () => {
      const library = "/mnt/steam-library";
      const common = path.join(library, "steamapps", "common");
      const dir = path.join(common, "Proton Secondary");
      const executable = path.join(dir, "proton");
      require("../../src/main/steamPaths").getSteamLibraryPathsAsync.mockResolvedValue([library]);
      mockAccess.mockImplementation(async file => {
        if (file !== common && file !== executable) throw new Error("ENOENT");
      });
      mockReaddir.mockResolvedValue(["Proton Secondary"]);
      mockStat.mockImplementation(async file => ({ isDirectory: () => file === dir, isFile: () => file === executable }));
      expect(await launchProton.verifyProtonPath(executable, "default")).toBe(true);
      expect(await launchProton.verifyProtonPath("/other/proton", "default")).toBe(false);
      expect(mockAccess).toHaveBeenCalledWith(executable, 1);
    });
    test("discovers secondary-library Proton and refreshes a cached scan", async () => {
      const steamPaths = require("../../src/main/steamPaths");
      steamPaths.getSteamLibraryPathsAsync.mockResolvedValue(["/mnt/games/Steam"]);
      const commonDir = "/mnt/games/Steam/steamapps/common";
      const protonExe = `${commonDir}/Proton Experimental/proton`;
      expect(await launchProton.scanProtonVersions()).toEqual([]);
      mockAccess.mockImplementation(p => p === commonDir || p === protonExe
        ? Promise.resolve() : Promise.reject(new Error("ENOENT")));
      mockReaddir.mockResolvedValue(["Proton Experimental"]);
      expect(await launchProton.scanProtonVersions()).toEqual([]);
      expect(await launchProton.scanProtonVersions(true)).toEqual([
        { name: "Proton Experimental", path: protonExe },
      ]);
    });
    test("returns empty array when no search paths exist", async () => {
      const versions = await launchProton.scanProtonVersions();

      expect(versions).toEqual([]);
      expect(mockReaddir).not.toHaveBeenCalled();
    });

    test("finds Proton builds in compatibilitytools.d", async () => {
      const protonExe = path.join(compatToolsDir, "GE-Proton-9-5", "proton");
      mockAccess.mockImplementation((p) => {
        if (p === compatToolsDir || p === protonExe) return Promise.resolve();
        return Promise.reject(new Error("ENOENT"));
      });
      mockReaddir.mockResolvedValue(["GE-Proton-9-5", "SteamTinkerLaunch"]);

      const versions = await launchProton.scanProtonVersions();

      expect(versions).toEqual([{ name: "GE-Proton-9-5", path: protonExe }]);
    });

    test("matches the proton name case-insensitively", async () => {
      const protonExe = path.join(compatToolsDir, "PROTON Experimental", "proton");
      mockAccess.mockImplementation((p) => {
        if (p === compatToolsDir || p === protonExe) return Promise.resolve();
        return Promise.reject(new Error("ENOENT"));
      });
      mockReaddir.mockResolvedValue(["PROTON Experimental"]);

      const versions = await launchProton.scanProtonVersions();

      expect(versions).toEqual([
        { name: "PROTON Experimental", path: protonExe },
      ]);
    });

    test("skips entries without a proton executable", async () => {
      mockAccess.mockImplementation((p) => {
        if (p === compatToolsDir) return Promise.resolve();
        return Promise.reject(new Error("ENOENT")); // proton exe missing
      });
      mockReaddir.mockResolvedValue(["GE-Proton-Broken"]);

      expect(await launchProton.scanProtonVersions()).toEqual([]);
    });

    test("skips entries that are not directories", async () => {
      mockAccess.mockImplementation((p) => {
        if (p === compatToolsDir) return Promise.resolve();
        return Promise.reject(new Error("ENOENT"));
      });
      mockReaddir.mockResolvedValue(["proton-readme.txt"]);
      mockStat.mockResolvedValue({ isDirectory: () => false });

      expect(await launchProton.scanProtonVersions()).toEqual([]);
    });

    test("deduplicates versions by name across search paths", async () => {
      const exeA = path.join(compatToolsDir, "GE-Proton-9-5", "proton");
      mockAccess.mockImplementation((p) => {
        if (p === compatToolsDir || p === compatToolsDirAlt || p === exeA) {
          return Promise.resolve();
        }
        return Promise.reject(new Error("ENOENT"));
      });
      mockReaddir.mockResolvedValue(["GE-Proton-9-5"]);

      const versions = await launchProton.scanProtonVersions();

      expect(versions).toHaveLength(1);
      expect(versions[0].name).toBe("GE-Proton-9-5");
    });

    test("caches results across calls", async () => {
      const protonExe = path.join(compatToolsDir, "GE-Proton-9-5", "proton");
      mockAccess.mockImplementation((p) => {
        if (p === compatToolsDir || p === protonExe) return Promise.resolve();
        return Promise.reject(new Error("ENOENT"));
      });
      mockReaddir.mockResolvedValue(["GE-Proton-9-5"]);

      const first = await launchProton.scanProtonVersions();
      const second = await launchProton.scanProtonVersions();

      expect(second).toEqual(first);
      expect(mockReaddir).toHaveBeenCalledTimes(1);
    });

    test("tolerates readdir failures and continues", async () => {
      mockAccess.mockImplementation((p) => {
        if (p === compatToolsDir) return Promise.resolve();
        return Promise.reject(new Error("ENOENT"));
      });
      mockReaddir.mockRejectedValue(new Error("EACCES"));
      const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

      const versions = await launchProton.scanProtonVersions();

      expect(versions).toEqual([]);
      expect(errorSpy).toHaveBeenCalled();
    });
  });


  describe("launchViaProton", () => {
    test("throws when no Proton path is configured", async () => {
      await expect(
        launchProton.launchViaProton([], { ...settings, protonPath: "" }, jest.fn()),
      ).rejects.toThrow("No Proton path configured");
      await expect(
        launchProton.launchViaProton([], { ...settings, protonPath: 42 }, jest.fn()),
      ).rejects.toThrow("No Proton path configured");
    });

    test("throws when the Proton executable is missing", async () => {
      mockAccess.mockRejectedValue(new Error("ENOENT"));

      await expect(
        launchProton.launchViaProton([], settings, jest.fn()),
      ).rejects.toThrow("Proton executable not found");
    });

    test("throws when DayZ_x64.exe cannot be found", async () => {
      mockAccess.mockImplementation((p) => {
        if (p === compatToolsDir || p === settings.protonPath) return Promise.resolve();
        return Promise.reject(new Error("ENOENT"));
      });

      await expect(
        launchProton.launchViaProton([], settings, jest.fn()),
      ).rejects.toThrow("Cannot find DayZ_x64.exe");
    });

    test("rejects unrecognized arbitrary executable as protonPath", async () => {
      mockAccess.mockResolvedValue();
      mockStat.mockResolvedValue({ isDirectory: () => false, isFile: () => true });

      await expect(
        launchProton.launchViaProton([], { ...settings, protonPath: "/bin/sh" }, jest.fn()),
      ).rejects.toThrow("not a recognized Proton installation");
    });

    test("rejects disallowed wrapper commands and dangerous environment variables in launchParams", async () => {
      mockAccess.mockImplementation(launchPathsExist);

      await expect(
        launchProton.launchViaProton(
          [],
          { ...settings, launchParams: "bash -c evil %command%" },
          jest.fn(),
        ),
      ).rejects.toThrow("Disallowed launch wrapper command");

      await expect(
        launchProton.launchViaProton(
          [],
          { ...settings, launchParams: "LD_PRELOAD=/tmp/evil.so %command%" },
          jest.fn(),
        ),
      ).rejects.toThrow("Disallowed launch environment variable");
    });

    test("launches directly with Proton and prepares env, dxvk and appid file", async () => {
      mockAccess.mockImplementation(launchPathsExist);
      const handleGameExit = jest.fn();
      const args = ["-connect", "1.2.3.4"];

      await launchProton.launchViaProton(args, settings, handleGameExit);

      expect(mockWriteFile).toHaveBeenCalledWith(appidFile, "221100", "utf8");
      expect(mockBuildEnvironment).toHaveBeenCalledWith(
        settings,
        compatDataPath,
      );
      expect(mockConfigureDxvk).toHaveBeenCalledWith(
        settings,
        { MOCK_ENV: "1" },
      );
      expect(mockSpawn).toHaveBeenCalledWith(
        settings.protonPath,
        ["waitforexitandrun", dayzExe, "-connect", "1.2.3.4"],
        { env: { MOCK_ENV: "1" }, stdio: "ignore" },
      );
      expect(mockLockAndDelay).toHaveBeenCalled();
      // Steam singleton lock must happen before the process is spawned
      expect(mockLockAndDelay.mock.invocationCallOrder[0]).toBeLessThan(
        mockSpawn.mock.invocationCallOrder[0],
      );
    });

    test("prefixes with gamemoderun and mangohud when enabled", async () => {
      mockAccess.mockImplementation(launchPathsExist);
      const wrappedSettings = {
        ...settings,
        enableGameMode: true,
        mangoHudEnabled: true,
      };

      await launchProton.launchViaProton([], wrappedSettings, jest.fn());

      const [cmd, args] = mockSpawn.mock.calls[0];
      expect(cmd).toBe("/usr/bin/gamemoderun");
      expect(args[0]).toBe("/usr/bin/mangohud");
      expect(args[1]).toBe(settings.protonPath);
      expect(args[2]).toBe("waitforexitandrun");
    });

    test("expands the %command% placeholder in launch params", async () => {
      mockAccess.mockImplementation(launchPathsExist);
      const expandedSettings = {
        ...settings,
        launchParams: "gamemoderun %command%",
      };

      await launchProton.launchViaProton(
        ["-connect", "1.2.3.4"],
        expandedSettings,
        jest.fn(),
      );

      const [cmd, args] = mockSpawn.mock.calls[0];
      expect(cmd).toBe("/usr/bin/gamemoderun");
      expect(args).toEqual([
        settings.protonPath,
        "waitforexitandrun",
        dayzExe,
        "-connect",
        "1.2.3.4",
      ]);
      expect(args.some((a) => a.includes("%command%"))).toBe(false);
    });

    test("validates nested wrappers and keeps private game arguments out of logs", async () => {
      mockAccess.mockImplementation(launchPathsExist);
      const log = jest.spyOn(console, "log").mockImplementation(() => {});
      try {
        await launchProton.launchViaProton([], { ...settings,
          launchParams: "gamescope -W 1920 -- mangohud --dlsym %command% -password=fixture-value",
        }, jest.fn());
        expect(mockSpawn.mock.calls[0].slice(0, 2)).toEqual(["/usr/bin/gamescope", [
          "-W", "1920", "--", "/usr/bin/mangohud", "--dlsym", settings.protonPath, "waitforexitandrun", dayzExe, "-password=fixture-value",
        ]]);
        expect(JSON.stringify(log.mock.calls)).not.toContain("fixture-value");
      } finally { log.mockRestore(); }
    });

    test("accepts quoted DXVK_HUD, negative MALLOC_TRIM_THRESHOLD_, and common gamescope switches", async () => {
      mockAccess.mockImplementation(launchPathsExist);
      await launchProton.launchViaProton([], {
        ...settings,
        launchParams: 'MALLOC_TRIM_THRESHOLD_=-1 DXVK_HUD="fps,memory" gamescope -e --mangoapp -- %command%',
      }, jest.fn());
      const [cmd, args, opts] = mockSpawn.mock.calls[0];
      expect(cmd).toBe("/usr/bin/gamescope");
      expect(args).toEqual(["-e", "--mangoapp", "--", settings.protonPath, "waitforexitandrun", dayzExe]);
      expect(opts.env.MALLOC_TRIM_THRESHOLD_).toBe("-1");
      expect(opts.env.DXVK_HUD).toBe("fps,memory");
    });

    test.each(["/home/player/gamescope %command%", "gamescope --unknown-option %command%", "nice -n fast %command%"])(
      "rejects unsupported wrapper paths and options before spawning", async launchParams => {
        mockAccess.mockImplementation(launchPathsExist);
        await expect(launchProton.launchViaProton([], { ...settings, launchParams }, jest.fn())).rejects.toThrow();
        expect(mockSpawn).not.toHaveBeenCalled();
      });

    test("accepts the legacy gamescope command marker", async () => {
      mockAccess.mockImplementation(launchPathsExist);
      const expandedSettings = {
        ...settings,
        launchParams: "gamescope --exec=%command%",
      };

      await launchProton.launchViaProton([], expandedSettings, jest.fn());

      const [cmd, args] = mockSpawn.mock.calls[0];
      expect(cmd).toBe("/usr/bin/gamescope");
      expect(args.slice(0, 4)).toEqual(["--", settings.protonPath, "waitforexitandrun", dayzExe]);
      expect(args.some((a) => a.includes("%command%"))).toBe(false);
    });

    test("preserves wrapper symlink invocation path for multicall binaries like BusyBox", async () => {
      mockAccess.mockImplementation((p) => (p === "/bin/busybox" ? Promise.resolve() : launchPathsExist(p)));
      mockStat.mockImplementation((p) =>
        Promise.resolve({
          isDirectory: () => p !== settings.protonPath,
          isFile: () => p === settings.protonPath || p === "/bin/busybox" || p.startsWith("/usr/bin/"),
        }),
      );
      const realpathSpy = jest.spyOn(require("node:fs").promises, "realpath")
        .mockImplementation(async (file) => (file === "/usr/bin/nice" ? "/bin/busybox" : file));
      try {
        await launchProton.launchViaProton([], {
          ...settings,
          launchParams: "nice -n 5 %command%",
        }, jest.fn());
        const [cmd, args] = mockSpawn.mock.calls[0];
        expect(cmd).toBe("/usr/bin/nice");
        expect(args).toEqual(["-n", "5", settings.protonPath, "waitforexitandrun", dayzExe]);
      } finally {
        realpathSpy.mockRestore();
      }
    });

    test("rejects wrapper symlinks resolving outside trusted system roots", async () => {
      mockAccess.mockImplementation(launchPathsExist);
      const realpathSpy = jest.spyOn(require("node:fs").promises, "realpath")
        .mockImplementation(async (file) => (file === "/usr/bin/nice" ? "/tmp/busybox" : file));
      try {
        await expect(launchProton.launchViaProton([], {
          ...settings,
          launchParams: "nice -n 5 %command%",
        }, jest.fn())).rejects.toThrow("Could not find an installed nice wrapper");
        expect(mockSpawn).not.toHaveBeenCalled();
      } finally {
        realpathSpy.mockRestore();
      }
    });

    test("strips leading environment variables and assigns them to env object", async () => {
      mockAccess.mockImplementation(launchPathsExist);
      const expandedSettings = {
        ...settings,
        launchParams: "DXVK_HUD=fps OBS_VKCAPTURE=1 %command% -nosplash",
      };

      await launchProton.launchViaProton(
        [],
        expandedSettings,
        jest.fn(),
      );

      const [cmd, args, options] = mockSpawn.mock.calls[0];
      expect(cmd).toBe(settings.protonPath);
      expect(options.env.DXVK_HUD).toBe("fps");
      expect(options.env.OBS_VKCAPTURE).toBe("1");
      expect(args).toEqual([
        "waitforexitandrun",
        dayzExe,
        "-nosplash",
      ]);
      // Verify -nosplash was not duplicated in args
      expect(args.filter((a) => a === "-nosplash")).toHaveLength(1);
    });

    test("prepends enabled wrappers when %command% is present without wrappers in launchParams", async () => {
      mockAccess.mockImplementation(launchPathsExist);
      const expandedSettings = {
        ...settings,
        enableGameMode: true,
        mangoHudEnabled: true,
        launchParams: "%command%",
      };

      await launchProton.launchViaProton([], expandedSettings, jest.fn());

      const [cmd, args] = mockSpawn.mock.calls[0];
      expect(cmd).toBe("/usr/bin/gamemoderun");
      expect(args[0]).toBe("/usr/bin/mangohud");
      expect(args[1]).toBe(settings.protonPath);
    });

    test("does not duplicate wrapper prefixes already specified in launchParams", async () => {
      mockAccess.mockImplementation(launchPathsExist);
      const expandedSettings = {
        ...settings,
        enableGameMode: true,
        launchParams: "gamemoderun %command%",
      };

      await launchProton.launchViaProton([], expandedSettings, jest.fn());

      const [cmd, args] = mockSpawn.mock.calls[0];
      expect(cmd).toBe("/usr/bin/gamemoderun");
      expect(args[0]).toBe(settings.protonPath);
      expect(args.filter((a) => a === "/usr/bin/gamemoderun")).toHaveLength(0);
    });

    test("rejects when the child process fails to spawn", async () => {
      mockAccess.mockImplementation(launchPathsExist);
      mockSpawn.mockImplementation(() =>
        makeChild(new Error("spawn failed")),
      );

      await expect(
        launchProton.launchViaProton([], settings, jest.fn()),
      ).rejects.toThrow("spawn failed");
      expect(mockUnlockForLaunch).toHaveBeenCalled();
    });

    test("reports non-zero exit through handleGameExit", async () => {
      mockAccess.mockImplementation(launchPathsExist);
      let child;
      mockSpawn.mockImplementation(() => {
        child = makeChild();
        return child;
      });
      const handleGameExit = jest.fn();

      await launchProton.launchViaProton([], settings, handleGameExit);
      child._triggerExit(1);

      expect(handleGameExit).toHaveBeenCalledWith(new Error("Process exited with code 1"));
      expect(mockUnlockForLaunch).toHaveBeenCalled();
    });

    test("does not call handleGameExit on a clean exit", async () => {
      mockAccess.mockImplementation(launchPathsExist);
      let child;
      mockSpawn.mockImplementation(() => {
        child = makeChild();
        return child;
      });
      const handleGameExit = jest.fn();

      await launchProton.launchViaProton([], settings, handleGameExit);
      child._triggerExit(0);

      expect(handleGameExit).not.toHaveBeenCalled();
      expect(mockUnlockForLaunch).toHaveBeenCalled();
    });

    test("tolerates steam_appid.txt write failures and still launches", async () => {
      mockAccess.mockImplementation(launchPathsExist);
      mockWriteFile.mockRejectedValue(new Error("EACCES"));
      const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

      await expect(
        launchProton.launchViaProton([], settings, jest.fn()),
      ).resolves.toBeUndefined();

      expect(mockSpawn).toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalled();
    });

    test("resolves DayZ in secondary library when modDirectory is symlinked or external", async () => {
      const secondarySteamapps = "/mnt/games/SteamLibrary/steamapps";
      const secondaryDayz = path.join(secondarySteamapps, "common", "DayZ", "DayZ_x64.exe");

      mockAccess.mockImplementation((p) => {
        if (p === compatToolsDir || p === settings.protonPath || p === secondaryDayz) {
          return Promise.resolve();
        }
        return Promise.reject(new Error("ENOENT"));
      });

      mockFindDayzSteamapps.mockResolvedValueOnce(secondarySteamapps);

      await launchProton.launchViaProton(
        [],
        { ...settings, modDirectory: "/symlinked/mods" },
        jest.fn(),
      );

      expect(mockSpawn).toHaveBeenCalledWith(
        settings.protonPath,
        ["waitforexitandrun", secondaryDayz],
        expect.any(Object),
      );
    });
  });
});

