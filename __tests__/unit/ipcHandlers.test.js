describe("ipcHandlers", () => {
  let handlers;
  let listeners;
  let mockSettings;
  let mockServers;
  let mockGame;
  let mockServerQuery;
  let mockModManager;
  let mockUpdater;
  let mockLogParser;
  let mockSteamworks;
  let mockDepResolver;
  let mockWatchlist;
  let mockFavoriteQueries;
  let mockSystemCheck;
  let mockRealpath;
  let mockFsAccess;
  let mockFsStatfs;
  let mockExecFile;
  let mockShell;
  let event;

  beforeEach(() => {
    jest.resetModules();
    handlers = new Map();
    listeners = new Map();

    mockSettings = {
      loadSettingsAsync: jest.fn().mockResolvedValue({ modDirectory: "/mod/dir" }),
      saveSettings: jest.fn().mockResolvedValue(true),
      getDefaultSettings: jest.fn(() => ({ theme: "tactical-dark" })),
    };
    mockServers = {
      fetchDayZServers: jest.fn().mockResolvedValue({ servers: [], hostedAvailable: true }),
      refreshServerModCache: jest
        .fn()
        .mockResolvedValue({ mods: [{ id: "1", name: "M" }], modded: true, timestamp: 123456 }),
    };
    mockGame = {
      checkMods: jest.fn().mockResolvedValue({ missingMods: [], hasAllMods: true }),
      launchDayZ: jest.fn().mockResolvedValue(),
      openWorkshopPage: jest.fn(),
      scanProtonVersions: jest.fn().mockResolvedValue([]),
      checkGameMode: jest.fn().mockResolvedValue(true),
    };
    mockServerQuery = {
      pingServer: jest.fn().mockResolvedValue({ ping: 10 }),
      queryServerGameDig: jest
        .fn()
        .mockResolvedValue({ mods: [{ id: "123", name: "Mod" }] }),
    };
    mockModManager = {
      scanMods: jest.fn().mockResolvedValue({
        scanId: 1,
        root: "/mod/dir",
        status: "complete",
        reason: null,
        mods: [{ id: "123" }],
        totalSizeBytes: 1024,
        sizeComplete: true,
      }),
      getInstalledMods: jest.fn().mockResolvedValue([{ id: "123" }]),
      checkModUpdates: jest.fn().mockResolvedValue([]),
      checkModUpdatesDetailed: jest.fn().mockResolvedValue({ outdatedMods: [] }),
      deleteMod: jest.fn().mockResolvedValue(true),
      openModFolder: jest.fn().mockResolvedValue(true),
    };
    mockUpdater = {
      autoUpdater: {
        downloadUpdate: jest.fn().mockResolvedValue(),
        quitAndInstall: jest.fn(),
      },
      checkForUpdates: jest.fn().mockResolvedValue({ kind: "none" }),
      ensureAppImageUpdateChecked: jest.fn().mockResolvedValue(),
      isSystemInstall: jest.fn(() => false),
      canUpdateAppImage: jest.fn().mockResolvedValue(true),
    };
    mockLogParser = {
      getRecentLogs: jest.fn().mockResolvedValue([{ status: "CLEAN" }]),
      getSessionSummary: jest.fn().mockResolvedValue({ crashes: 0 }),
      getDiagnosticsSnapshot: jest.fn().mockResolvedValue({
        logs: [{ status: "CLEAN" }],
        summary: { crashes: 0 },
      }),
    };
    mockSteamworks = {
      getUserProfile: jest.fn().mockResolvedValue({ name: "user" }),
      subscribeMod: jest.fn().mockResolvedValue(),
      unsubscribeMod: jest.fn().mockResolvedValue(),
      getDownloadProgress: jest.fn().mockResolvedValue(0.5),
      getModState: jest.fn().mockResolvedValue(4),
    };
    mockDepResolver = {
      resolveDependencies: jest.fn().mockResolvedValue({ tree: [] }),
      resolveBatchDependencies: jest.fn().mockResolvedValue({}),
      getModDownloadSizes: jest.fn().mockResolvedValue([{ id: "123", sizeBytes: 1000 }]),
    };
    mockWatchlist = {
      events: new (require("node:events").EventEmitter)(),
      getSnapshot: jest.fn().mockResolvedValue({ revision: 1, entries: [] }),
      command: jest.fn().mockResolvedValue({ revision: 2, entries: [] }),
      refresh: jest.fn().mockResolvedValue({ checked: 1, unreachable: 0 }),
      configure: jest.fn().mockResolvedValue(), beginConnection: jest.fn(() => "connection-fixture"),
      finishConnection: jest.fn(), assertConnection: jest.fn(), launched: jest.fn(), releaseOwner: jest.fn(),
    };
    mockSystemCheck = { runSystemCheck: jest.fn().mockResolvedValue([]) };

    mockRealpath = jest.fn((p) => Promise.resolve(p));
    mockFsAccess = jest.fn().mockResolvedValue();
    mockFsStatfs = jest.fn();
    mockExecFile = jest.fn();
    mockShell = {
      openExternal: jest.fn().mockResolvedValue(),
      showItemInFolder: jest.fn(),
    };

    jest.doMock(
      "electron",
      () => ({
        app: {
          getPath: jest.fn(() => "/home/test"),
          getVersion: jest.fn(() => "1.5.0"),
        },
        ipcMain: {
          handle: jest.fn((channel, fn) => handlers.set(channel, fn)),
          on: jest.fn((channel, fn) => listeners.set(channel, fn)),
        },
        shell: mockShell,
        BrowserWindow: { getFocusedWindow: jest.fn(() => null), getAllWindows: jest.fn(() => event ? [{ isDestroyed: () => false, webContents: event.sender }] : []) },
      }),
      { virtual: true },
    );
    jest.doMock("fs", () => ({
      promises: { realpath: mockRealpath, access: mockFsAccess, statfs: mockFsStatfs },
    }));
    jest.doMock("node:fs", () => ({
      promises: { realpath: mockRealpath, access: mockFsAccess, statfs: mockFsStatfs },
    }));
    jest.doMock("child_process", () => ({ execFile: mockExecFile }));
    jest.doMock("../../src/main/settings", () => mockSettings);
    jest.doMock("../../src/main/servers", () => mockServers);
    jest.doMock("../../src/main/game", () => mockGame);
    jest.doMock("../../src/main/serverQuery", () => mockServerQuery);
    jest.doMock("../../src/main/modManager", () => mockModManager);
    jest.doMock("../../src/main/updater", () => mockUpdater);
    jest.doMock("../../src/main/logParser", () => mockLogParser);
    jest.doMock("../../src/main/steamworksManager", () => mockSteamworks);
    jest.doMock("../../src/main/steamDependencyResolver", () => mockDepResolver);
    mockFavoriteQueries = {
      events: new (require("node:events").EventEmitter)(),
      add: jest.fn().mockResolvedValue({ revision: 2, entries: [], groups: [] }),
      getSnapshot: jest.fn().mockResolvedValue({ revision: 1, entries: [], groups: [] }),
      snapshot: jest.fn(() => ({ revision: 2, entries: [], groups: [] })),
    };
    jest.doMock("../../src/main/favorites", () => ({ update: jest.fn(), remove: jest.fn(), group: jest.fn() }));
    jest.doMock("../../src/main/favoritesQueries", () => mockFavoriteQueries);
    jest.doMock("../../src/main/watchlistMonitor", () => ({ monitor: mockWatchlist }));
    jest.doMock("../../src/main/systemCheck", () => mockSystemCheck);
    jest.doMock("../../src/main/steamPaths", () => ({
      getSteamLibraryPathsAsync: jest.fn().mockResolvedValue([]),
    }));
    jest.doMock("../../src/main/logger", () => ({
      getLogFilePath: jest.fn(() => "/var/log/dzlinux.log"),
    }));

    const { registerIpcHandlers } = require("../../src/main/ipcHandlers");
    registerIpcHandlers();

    event = {
      sender: { id: 1, on: jest.fn(), once: jest.fn(), removeListener: jest.fn(), isDestroyed: jest.fn(() => false), send: jest.fn() },
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe("settings handlers", () => {
    test("get-version returns the app version", () => {
      expect(handlers.get("get-version")()).toBe("1.5.0");
    });

    test("load-settings returns settings from the async loader", async () => {
      const result = await handlers.get("load-settings")();
      expect(result).toEqual({ modDirectory: "/mod/dir" });
      expect(mockSettings.loadSettingsAsync).toHaveBeenCalled();
    });

    test("save-settings rejects non-object payloads", async () => {
      await expect(handlers.get("save-settings")(event, null)).rejects.toThrow(
        "Invalid settings payload",
      );
      await expect(handlers.get("save-settings")(event, [1, 2])).rejects.toThrow(
        "Invalid settings payload",
      );
      expect(mockSettings.saveSettings).not.toHaveBeenCalled();
    });

    test("save-settings delegates valid payloads", async () => {
      const settings = { theme: "tactical-dark" };
      await expect(
        handlers.get("save-settings")(event, settings),
      ).resolves.toBe(true);
      expect(mockSettings.saveSettings).toHaveBeenCalledWith(settings);
    });

    test("get-default-settings delegates to the settings manager", () => {
      expect(handlers.get("get-default-settings")()).toEqual({
        theme: "tactical-dark",
      });
    });

    test("favorite add propagates invalid payload errors", async () => {
      mockFavoriteQueries.add.mockRejectedValueOnce(new Error("Invalid favorite configuration"));
      await expect(handlers.get("favorites:add")(event, { ip: "bad!!" }, null)).rejects.toThrow("Invalid favorite configuration");
      expect(mockSettings.saveSettings).not.toHaveBeenCalled();
    });
    test("favorite add delegates a targeted command rather than a full settings snapshot", async () => {
      const input = { ip: "1.2.3.4", port: 2302 };
      await handlers.get("favorites:add")(event, input, null);
      expect(mockFavoriteQueries.add).toHaveBeenCalledWith(event.sender.id, input, null);
    });
  });

  describe("server query handlers", () => {
    test("fetch-servers returns the authoritative server list without duplicate servers-batch emission", async () => {
      const data = { servers: [{ ip: "1.1.1.1" }], hostedAvailable: true };
      mockServers.fetchDayZServers.mockResolvedValue(data);

      const result = await handlers.get("fetch-servers")(event, 7);

      expect(result).toEqual(data);
      expect(mockServers.fetchDayZServers).toHaveBeenCalledWith(7);
      expect(event.sender.send).not.toHaveBeenCalledWith(
        "servers-batch",
        expect.anything(),
        expect.anything(),
      );
    });

    test("query-mods returns null for invalid addresses", async () => {
      const result = await handlers.get("query-mods")(
        event,
        "not an ip!!",
        2302,
        null,
      );
      expect(result).toBeNull();
      expect(mockServerQuery.queryServerGameDig).not.toHaveBeenCalled();
    });

    test("query-mods returns the mod list on success", async () => {
      const result = await handlers.get("query-mods")(
        event,
        "1.2.3.4",
        2302,
        2303,
      );
      expect(result).toEqual([{ id: "123", name: "Mod" }]);
      expect(mockServerQuery.queryServerGameDig).toHaveBeenCalledWith(
        "1.2.3.4",
        2302,
        2303,
        undefined,
        { requireMods: true },
      );
    });

    test("query-mods returns null when the server is unreachable", async () => {
      mockServerQuery.queryServerGameDig.mockResolvedValue(null);
      const result = await handlers.get("query-mods")(event, "1.2.3.4", 2302);
      expect(result).toBeNull();
    });

    test("missing rules are not reported as an empty mod list", async () => {
      mockServerQuery.queryServerGameDig.mockResolvedValue({ mods: null });
      expect(await handlers.get("query-mods")(event, "1.2.3.4", 2302)).toBeNull();
    });

    test("refresh-mod-cache returns null for invalid input", async () => {
      const result = await handlers.get("refresh-mod-cache")(
        event,
        "1.2.3.4",
        99999,
        null,
      );
      expect(result).toBeNull();
      expect(mockServers.refreshServerModCache).not.toHaveBeenCalled();
    });

    test("refresh-mod-cache returns mods and verification timestamp for valid input", async () => {
      const result = await handlers.get("refresh-mod-cache")(
        event,
        "1.2.3.4",
        2302,
        2303,
      );
      expect(result).toEqual({ mods: [{ id: "1", name: "M" }], modded: true, modsVerifiedAt: 123456 });
    });
  });


  describe("ping cancellation", () => {
    test("background mod enrichment receives generation cancellation", async () => {
      let finish;
      mockServerQuery.queryServerGameDig.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
      const result = handlers.get("query-mods")(event, "1.2.3.4", 2302, 2303, "gen1:mods:1");
      const signal = mockServerQuery.queryServerGameDig.mock.calls[0][3];
      listeners.get("cancel-ping-generation")(null, "gen1");
      expect(signal.aborted).toBe(true);
      finish({ mods: [{ id: "123" }] });
      expect(await result).toBeNull();
    });
    test("ping-server returns null for invalid port", async () => {
      const result = await handlers.get("ping-server")(
        event,
        "1.2.3.4",
        70000,
        null,
        "req-1",
      );
      expect(result).toBeNull();
      expect(mockServerQuery.pingServer).not.toHaveBeenCalled();
    });

    test("ping-server without a request id delegates directly", async () => {
      const result = await handlers.get("ping-server")(event, "1.2.3.4", 2302);
      expect(result).toEqual({ ping: 10 });
      expect(mockServerQuery.pingServer).toHaveBeenCalledWith(
        "1.2.3.4",
        2302,
        undefined,
      );
    });

    test("ping-server resolves null when cancelled mid-flight", async () => {
      let resolvePing;
      mockServerQuery.pingServer.mockImplementation(
        () => new Promise((resolve) => { resolvePing = resolve; }),
      );

      const promise = handlers.get("ping-server")(
        event,
        "1.2.3.4",
        2302,
        null,
        "gen1:req1",
      );
      listeners.get("cancel-ping-request")(null, "gen1:req1");
      expect(mockServerQuery.pingServer.mock.calls[0][3].aborted).toBe(true);
      resolvePing({ ping: 10 });

      await expect(promise).resolves.toBeNull();
    });

    test("cancel-ping-generation only cancels its own generation", async () => {
      const resolvers = [];
      mockServerQuery.pingServer.mockImplementation(
        () => new Promise((resolve) => resolvers.push(resolve)),
      );

      const p1 = handlers.get("ping-server")(event, "1.1.1.1", 2302, null, "gen1:a");
      const p2 = handlers.get("ping-server")(event, "2.2.2.2", 2302, null, "gen2:b");
      listeners.get("cancel-ping-generation")(null, "gen1");
      resolvers.forEach((resolve) => resolve({ ping: 10 }));

      await expect(p1).resolves.toBeNull();
      await expect(p2).resolves.toEqual({ ping: 10 });
    });

    test("cancel listeners ignore malformed identifiers", () => {
      expect(() =>
        listeners.get("cancel-ping-generation")(null, {}),
      ).not.toThrow();
      expect(() =>
        listeners.get("cancel-ping-request")(null, 123),
      ).not.toThrow();
    });

    test("reusing a request ID aborts the earlier request and preserves cancellation ownership for the newer request (R07)", async () => {
      const pingCalls = [];
      mockServerQuery.pingServer.mockImplementation(
        (_ip, _port, _qPort, signal) =>
          new Promise((resolve) => {
            pingCalls.push({ resolve, signal });
          }),
      );

      const pA = handlers.get("ping-server")(event, "1.1.1.1", 2302, null, "gen1:dup");
      const pB = handlers.get("ping-server")(event, "2.2.2.2", 2302, null, "gen1:dup");

      expect(pingCalls[0].signal.aborted).toBe(true);
      expect(pingCalls[1].signal.aborted).toBe(false);

      // Settle A first; B must remain registered so cancelling "gen1:dup" still aborts B
      pingCalls[0].resolve({ ping: 10 });
      await expect(pA).resolves.toBeNull();

      listeners.get("cancel-ping-request")(null, "gen1:dup");
      expect(pingCalls[1].signal.aborted).toBe(true);
      pingCalls[1].resolve({ ping: 20 });
      await expect(pB).resolves.toBeNull();

      // Same ownership guarantee for query-mods
      const modCalls = [];
      mockServerQuery.queryServerGameDig.mockImplementation(
        (_ip, _port, _qPort, signal) =>
          new Promise((resolve) => {
            modCalls.push({ resolve, signal });
          }),
      );
      const mA = handlers.get("query-mods")(event, "1.1.1.1", 2302, 2303, "gen1:mods:dup");
      const mB = handlers.get("query-mods")(event, "2.2.2.2", 2302, 2303, "gen1:mods:dup");
      expect(modCalls[0].signal.aborted).toBe(true);
      modCalls[0].resolve({ mods: [{ id: "1" }] });
      await expect(mA).resolves.toBeNull();
      listeners.get("cancel-ping-request")(null, "gen1:mods:dup");
      expect(modCalls[1].signal.aborted).toBe(true);
      modCalls[1].resolve({ mods: [{ id: "2" }] });
      await expect(mB).resolves.toBeNull();
    });
  });

  describe("game handlers", () => {
    test("launch-game rejects invalid arguments", async () => {
      await expect(
        handlers.get("launch-game")(event, "bad ip!!", 2302, []),
      ).rejects.toThrow("Invalid arguments");
      await expect(
        handlers.get("launch-game")(event, "1.2.3.4", 0, []),
      ).rejects.toThrow("Invalid arguments");
      await expect(
        handlers.get("launch-game")(event, "", 0, []),
      ).rejects.toThrow("Invalid arguments");
      await expect(
        handlers.get("launch-game")(event, "", 2302, []),
      ).rejects.toThrow("Invalid arguments");
      await expect(
        handlers.get("launch-game")(event, "1.2.3.4", "", []),
      ).rejects.toThrow("Invalid arguments");
      await expect(
        handlers.get("launch-game")(event, "1.2.3.4", 2302, "not-array"),
      ).rejects.toThrow("Invalid arguments");
      await expect(
        handlers.get("launch-game")(event, "1.2.3.4", 2302, [{ id: "abc" }]),
      ).rejects.toThrow("Invalid mod IDs");
      await expect(
        handlers.get("launch-game")(event, "1.2.3.4", 2302, [Number.MAX_SAFE_INTEGER + 2]),
      ).rejects.toThrow("Invalid mod IDs");
      expect(mockGame.launchDayZ).not.toHaveBeenCalled();
    });

    test("launch-game delegates valid input and normalizes primitive/numeric mod IDs", async () => {
      const mods = ["12345", 67890, { id: 111, name: "Extra" }];
      await handlers.get("launch-game")(event, "1.2.3.4", 2302, mods);
      expect(mockGame.launchDayZ).toHaveBeenCalledWith(
        "1.2.3.4",
        2302,
        [{ id: "12345" }, { id: "67890" }, { id: "111", name: "Extra" }],
        expect.any(Function),
      );
    });

    test("launch-game without connect info still validates mods", async () => {
      await handlers.get("launch-game")(event, null, null, []);
      expect(mockGame.launchDayZ).toHaveBeenCalledWith(null, null, [], expect.any(Function));
      await handlers.get("launch-game")(event, "", "", ["123"]);
      expect(mockGame.launchDayZ).toHaveBeenCalledWith("", "", [{ id: "123" }], expect.any(Function));
    });

    test("check-mods treats non-array input as empty", async () => {
      const result = await handlers.get("check-mods")(event, "junk");
      expect(result).toEqual({ missingMods: [], hasAllMods: true });
      expect(mockGame.checkMods).not.toHaveBeenCalled();
    });

    test("check-mods filters invalid mod entries", async () => {
      await handlers.get("check-mods")(event, [
        { id: "123" },
        { id: "abc" },
        null,
      ]);
      expect(mockGame.checkMods).toHaveBeenCalledWith([{ id: "123" }]);
    });

    test("open-workshop delegates to the game manager", () => {
      handlers.get("open-workshop")(event, "12345");
      expect(mockGame.openWorkshopPage).toHaveBeenCalledWith("12345");
    });

    test("check-gamemode and scan-proton-versions delegate", async () => {
      await expect(handlers.get("check-gamemode")()).resolves.toBe(true);
      await expect(handlers.get("scan-proton-versions")()).resolves.toEqual([]);
      expect(mockGame.scanProtonVersions).toHaveBeenLastCalledWith(false);
      await handlers.get("scan-proton-versions")(event, true);
      expect(mockGame.scanProtonVersions).toHaveBeenLastCalledWith(true);
    });
  });


  describe("mod handlers", () => {
    test("subscribe-mod rejects invalid mod ids", async () => {
      await expect(
        handlers.get("subscribe-mod")(event, "abc;drop"),
      ).rejects.toThrow("Invalid modId");
      expect(mockShell.openExternal).not.toHaveBeenCalled();
    });

    test("subscribe-mod opens the Steam workshop URL for valid ids", async () => {
      await handlers.get("subscribe-mod")(event, "12345");
      expect(mockShell.openExternal).toHaveBeenCalledWith(
        expect.stringContaining("id=12345"),
      );
    });

    test("get-installed-mods and scan-mods delegate", async () => {
      await expect(handlers.get("get-installed-mods")()).resolves.toEqual([
        { id: "123" },
      ]);
      await expect(handlers.get("scan-mods")(event, { force: true })).resolves.toEqual(
        expect.objectContaining({ status: "complete", mods: [{ id: "123" }] }),
      );
      expect(mockModManager.scanMods).toHaveBeenCalledWith({ force: true });
    });

    test("mod sizes delegate valid IDs and reject malformed or oversized requests", async () => {
      const handler = handlers.get("get-mod-download-sizes");
      await expect(handler(event, ["123", 456])).resolves.toEqual([
        { id: "123", sizeBytes: 1000 },
      ]);
      expect(mockDepResolver.getModDownloadSizes).toHaveBeenCalledWith(["123", 456]);
      for (const invalid of [null, "123", ["123", "bad"], Array(1001).fill("123")]) {
        await expect(handler(event, invalid)).rejects.toThrow("Invalid mod IDs");
      }
      expect(mockDepResolver.getModDownloadSizes).toHaveBeenCalledTimes(1);
    });

    test("check-mod-updates filters invalid entries", async () => {
      await handlers.get("check-mod-updates")(event, [
        { id: "123" },
        { id: "x" },
        null,
      ]);
      expect(mockModManager.checkModUpdates).toHaveBeenCalledWith(
        [{ id: "123" }],
        false,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    test("check-mod-updates-detailed filters invalid entries", async () => {
      await handlers.get("check-mod-updates-detailed")(event, [
        { id: "123" },
        {},
      ]);
      expect(mockModManager.checkModUpdatesDetailed).toHaveBeenCalledWith(
        [{ id: "123" }],
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    test("delete-mod and open-mod-folder delegate", async () => {
      await expect(handlers.get("delete-mod")(event, "123")).resolves.toBe(true);
      expect(mockModManager.deleteMod).toHaveBeenCalledWith("123");
      await handlers.get("open-mod-folder")(event, "456");
      expect(mockModManager.openModFolder).toHaveBeenCalledWith("456");
    });

    test("resolve-mod-dependencies rejects invalid ids", async () => {
      await expect(
        handlers.get("resolve-mod-dependencies")(event, "bad"),
      ).rejects.toThrow("Invalid modId");
      expect(mockDepResolver.resolveDependencies).not.toHaveBeenCalled();
    });

    test("resolve-mod-dependencies delegates valid ids as strings", async () => {
      await handlers.get("resolve-mod-dependencies")(event, 12345);
      expect(mockDepResolver.resolveDependencies).toHaveBeenCalledWith("12345");
    });

    test("resolve-mod-dependencies-batch reports invalid and omitted roots", async () => {
      const ids = Array.from({ length: 1005 }, (_, i) => String(i + 1));
      ids.push("bad", null);
      expect(await handlers.get("resolve-mod-dependencies-batch")(event, ids, 1)).toMatchObject({ omittedRoots: 7 });

      const calledWith = mockDepResolver.resolveBatchDependencies.mock.calls[0][0];
      expect(calledWith).toHaveLength(1000);
      expect(calledWith.every((id) => typeof id === "string")).toBe(true);
      expect(calledWith).not.toContain("bad");
    });

    test("superseded dependency scans abort and cancellation matches the active request", async () => {
      mockDepResolver.resolveBatchDependencies.mockImplementation((_ids, { signal }) =>
        new Promise(resolve => signal.addEventListener("abort", resolve, { once: true })));
      const resolveBatch = handlers.get("resolve-mod-dependencies-batch");
      const first = resolveBatch(event, ["123"], 1);
      const second = resolveBatch(event, ["234"], 2);
      await expect(first).resolves.toBeNull();
      listeners.get("cancel-mod-dependency-scan")(event, 1);
      expect(mockDepResolver.resolveBatchDependencies.mock.calls[1][1].signal.aborted).toBe(false);
      listeners.get("cancel-mod-dependency-scan")(event, 2);
      await expect(second).resolves.toBeNull();
    });
  });

  describe("watchlist handlers", () => {
    test("snapshot delegates to the main monitoring service", async () => {
      await expect(handlers.get("watchlist:snapshot")(event)).resolves.toEqual({ revision: 1, entries: [] });
    });
    test("watch commands propagate invalid payload errors", async () => {
      mockWatchlist.command.mockRejectedValueOnce(new Error("Invalid watch configuration"));
      await expect(handlers.get("watchlist:command")(event, "add", [{ ip: "bad!!" }])).rejects.toThrow("Invalid watch configuration");
    });
    test("watch commands delegate targeted configuration mutations", async () => {
      const watch = { ip: "1.2.3.4", port: 2302, condition: { type: "free-slots", value: 1 } };
      await handlers.get("watchlist:command")(event, "add", [watch]);
      expect(mockWatchlist.command).toHaveBeenCalledWith("add", [watch]);
    });
    test("refresh delegates without renderer-supplied server observations", async () => {
      await expect(handlers.get("watchlist:refresh")(event)).resolves.toEqual({ checked: 1, unreachable: 0 });
      expect(mockWatchlist.refresh).toHaveBeenCalledWith();
    });
    test("committed monitor snapshots are broadcast to a live renderer", () => {
      const snapshot = { revision: 5, entries: [] };
      mockWatchlist.events.emit("changed", snapshot);
      expect(event.sender.send).toHaveBeenCalledWith("watchlist:changed", snapshot);
    });
    test("startup alerts emitted before snapshot are buffered and flushed when renderer subscribes", async () => {
      const alert = { eventId: "evt-1", watchId: "w-1", condition: "At least 1 free slot", server: { ip: "1.2.3.4", port: 2302, name: "Server 1" } };
      mockWatchlist.events.emit("alert", alert);
      expect(event.sender.send).not.toHaveBeenCalledWith("watchlist:alert", alert);
      await handlers.get("watchlist:snapshot")(event);
      expect(event.sender.send).not.toHaveBeenCalledWith("watchlist:alert", alert);
      await handlers.get("watchlist:ready")(event);
      expect(event.sender.send).toHaveBeenCalledWith("watchlist:alert", alert);
    });
    test("multiple startup alerts flush as a single summary preserving total count above the detail cap", async () => {
      for (let i = 1; i <= 25; i++) {
        mockWatchlist.events.emit("alert", {
          eventId: `evt-${i}`,
          watchId: `w-${i}`,
          condition: "At least 1 free slot",
          server: { ip: "1.2.3.4", port: 2300 + i, name: `Server ${i}` },
        });
      }
      await handlers.get("watchlist:ready")(event);
      expect(event.sender.send).not.toHaveBeenCalledWith("watchlist:alert", expect.anything());
      expect(event.sender.send).toHaveBeenCalledWith("watchlist:alert-summary", expect.objectContaining({
        count: 25,
        watchIds: expect.arrayContaining(["w-6", "w-25"]),
      }));
      const summary = event.sender.send.mock.calls.find(([ch]) => ch === "watchlist:alert-summary")[1];
      expect(summary.alerts).toHaveLength(20);
      expect(summary.alerts[0].watchId).toBe("w-6");
      expect(summary.alerts[19].watchId).toBe("w-25");
    });
  });

  describe("steamworks handlers", () => {
    test("steamworks mod endpoints reject invalid mod ids", async () => {
      await expect(
        handlers.get("steamworks-subscribe")(event, "bad"),
      ).rejects.toThrow("Invalid modId");
      await expect(
        handlers.get("steamworks-unsubscribe")(event, "bad"),
      ).rejects.toThrow("Invalid modId");
      await expect(
        handlers.get("steamworks-download-info")(event, "bad"),
      ).rejects.toThrow("Invalid modId");
      await expect(
        handlers.get("steamworks-mod-state")(event, "bad"),
      ).rejects.toThrow("Invalid modId");
      expect(mockSteamworks.subscribeMod).not.toHaveBeenCalled();
    });

    test("steamworks-user-info delegates", async () => {
      await expect(handlers.get("steamworks-user-info")()).resolves.toEqual({
        name: "user",
      });
    });

    test("steamworks endpoints pass string ids to the manager", async () => {
      await handlers.get("steamworks-subscribe")(event, 123);
      expect(mockSteamworks.subscribeMod).toHaveBeenCalledWith("123");
      await handlers.get("steamworks-mod-state")(event, "456");
      expect(mockSteamworks.getModState).toHaveBeenCalledWith("456");
    });
  });

  describe("updater handlers", () => {
    test("check-for-updates passes through non-available results", async () => {
      await expect(handlers.get("check-for-updates")()).resolves.toEqual({
        kind: "none",
      });
    });

    test("check-for-updates rewrites available updates on system installs", async () => {
      mockUpdater.checkForUpdates.mockResolvedValue({
        kind: "available",
        currentVersion: "1.5.0",
        updateInfo: { downloadUrl: "https://example.com/dl" },
      });
      mockUpdater.isSystemInstall.mockReturnValue(true);

      const result = await handlers.get("check-for-updates")();

      expect(result).toEqual({
        kind: "system-package",
        currentVersion: "1.5.0",
        releaseUrl: "https://example.com/dl",
      });
    });

    test("download-update resolves true on success and false on failure", async () => {
      await expect(handlers.get("download-update")()).resolves.toBe(true);
      mockUpdater.autoUpdater.downloadUpdate.mockRejectedValue(
        new Error("network"),
      );
      const logSpy = jest.spyOn(console, "error").mockImplementation(() => {});
      await expect(handlers.get("download-update")()).resolves.toBe(false);
      logSpy.mockRestore();
    });

    test("install-update calls quitAndInstall", async () => {
      await handlers.get("install-update")();
      expect(mockUpdater.autoUpdater.quitAndInstall).toHaveBeenCalled();
    });

    test("update actions reject if the running image can no longer be replaced", async () => {
      mockUpdater.canUpdateAppImage.mockResolvedValue(false);
      await expect(handlers.get("download-update")()).rejects.toThrow("release page");
      await expect(handlers.get("install-update")()).rejects.toThrow("release page");
      expect(mockUpdater.autoUpdater.downloadUpdate).not.toHaveBeenCalled();
      expect(mockUpdater.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
    });
  });

  describe("system and path handlers", () => {
    test("open-external rejects non-http schemes", async () => {
      await expect(
        handlers.get("open-external")(event, "file:///etc/passwd"),
      ).rejects.toThrow("Invalid URL scheme");
      await expect(
        handlers.get("open-external")(event, "steam://openurl/x"),
      ).rejects.toThrow("Invalid URL scheme");
      expect(mockShell.openExternal).not.toHaveBeenCalled();
    });

    test("open-external allows http and https URLs", async () => {
      await handlers.get("open-external")(event, "https://example.com");
      expect(mockShell.openExternal).toHaveBeenCalledWith("https://example.com");
    });


    test("check-path-exists allows paths under Steam directories and rejects bare home", async () => {
      const allowed = await handlers.get("check-path-exists")(
        event,
        "/home/test/.steam/steam/steamapps",
      );
      expect(allowed).toBe(true);

      const denied = await handlers.get("check-path-exists")(
        event,
        "/home/test/.ssh/id_rsa",
      );
      expect(denied).toBe(false);
    });

    test("check-path-exists rejects paths outside allowed prefixes", async () => {
      const result = await handlers.get("check-path-exists")(event, "/etc/passwd");
      expect(result).toBe(false);
      expect(mockFsAccess).not.toHaveBeenCalled();
    });

    test("check-path-exists allows the configured mod directory", async () => {
      const result = await handlers.get("check-path-exists")(
        event,
        "/mod/dir/12345",
      );
      expect(result).toBe(true);
    });

    test("check-path-exists returns false when the file is missing", async () => {
      mockRealpath.mockRejectedValueOnce(new Error("ENOENT"));
      const result = await handlers.get("check-path-exists")(
        event,
        "/home/test/missing",
      );
      expect(result).toBe(false);
    });

    test("get-disk-space returns null for disallowed paths", async () => {
      const result = await handlers.get("get-disk-space")(event, "/etc");
      expect(result).toBeNull();
      expect(mockFsStatfs).not.toHaveBeenCalled();
    });

    test("get-disk-space parses statfs output for allowed paths", async () => {
      mockFsStatfs.mockResolvedValue({
        blocks: 1000,
        bsize: 1024,
        bavail: 750,
        bfree: 750,
      });

      mockRealpath.mockResolvedValueOnce("/home/test/.steam/real");
      const result = await handlers.get("get-disk-space")(event, "/home/test/.steam/link");

      expect(mockFsStatfs).toHaveBeenCalledWith("/home/test/.steam/real");
      expect(result).toEqual({ total: 1024000, used: 256000, free: 768000 });
    });

    test("get-disk-space returns null when statfs fails", async () => {
      mockFsStatfs.mockRejectedValue(new Error("statfs failed"));
      const result = await handlers.get("get-disk-space")(event, "/home/test");
      expect(result).toBeNull();
    });

    test("diagnostics endpoints delegate", async () => {
      await expect(handlers.get("get-diagnostics")()).resolves.toEqual([
        { status: "CLEAN" },
      ]);
      await expect(handlers.get("get-session-summary")()).resolves.toEqual({
        crashes: 0,
      });
      await expect(
        handlers.get("run-system-compatibility-check")(),
      ).resolves.toEqual([]);
    });

    test("open-log-file reveals the log in the file manager", () => {
      handlers.get("open-log-file")();
      expect(mockShell.showItemInFolder).toHaveBeenCalledWith(
        "/var/log/dzlinux.log",
      );
    });

    test("window controls tolerate no focused window", () => {
      expect(() => listeners.get("window-min")()).not.toThrow();
      expect(() => listeners.get("window-max")()).not.toThrow();
      expect(() => listeners.get("window-close")()).not.toThrow();
    });

    test("renderer-log logs only bounded string messages", () => {
      const logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
      listeners.get("renderer-log")(event, "normal message");
      expect(logSpy).toHaveBeenCalledWith("[RENDERER] normal message");

      logSpy.mockClear();
      listeners.get("renderer-log")(event, "x".repeat(4097));
      listeners.get("renderer-log")(event, { not: "a string" });
      listeners.get("renderer-log")(event, 12345);
      listeners.get("renderer-log")(event, null);
      expect(logSpy).not.toHaveBeenCalled();
      logSpy.mockRestore();
    });
  });
});

