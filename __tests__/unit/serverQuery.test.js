const fs = require("fs");
const path = require("path");
const os = require("os");

describe("serverQuery", () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dzlinux-query-"));
    jest.resetModules();

    jest.mock(
      "electron",
      () => ({
        app: { getPath: jest.fn(() => "/tmp/dzlinux-query-test") },
      }),
      { virtual: true },
    );

    jest.mock("gamedig", () => ({
      GameDig: { query: jest.fn() },
    }));
    jest.doMock("../../src/main/settings", () => ({
      loadSettingsAsync: jest.fn().mockResolvedValue({ queryConcurrency: 10 }),
    }));
  });

  afterEach(async () => {
    try {
      const sqPath = require.resolve("../../src/main/serverQuery");
      const sq = require.cache[sqPath]?.exports;
      if (sq && typeof sq.getCacheWriteQueue === "function") {
        await sq.getCacheWriteQueue();
      }
    } catch {
      // Ignore resolution errors if module wasn't loaded
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe("queryServerGameDig", () => {
    test("returns server info on success", async () => {
      const { GameDig } = require("gamedig");
      GameDig.query.mockResolvedValueOnce({
        ping: 50,
        players: [{ name: "player1" }, { name: "player2" }],
        maxplayers: 60,
        name: "Test Server",
        password: true,
        raw: {
          numplayers: 2,
          dayzMods: [{ workshopId: "12345", title: "Test Mod" }],
          tags: ["mod", "3rd"],
          rules: { island: "chernarusplus" },
        },
      });

      const serverQuery = require("../../src/main/serverQuery");
      const result = await serverQuery.queryServerGameDig("1.2.3.4", 2302, 2303);
      expect(result).toBeTruthy();
      expect(result.ping).toBe(50);
      expect(result.players).toBe(2);
      expect(result.maxPlayers).toBe(60);
      expect(result.name).toBe("Test Server");
      expect(result.status).toBe("online");
      expect(result.password).toBe(true);
    });

    test("returns null when all ports fail", async () => {
      const { GameDig } = require("gamedig");
      GameDig.query.mockRejectedValue(new Error("timeout"));

      const serverQuery = require("../../src/main/serverQuery");
      const result = await serverQuery.queryServerGameDig("1.2.3.4", 2302, 2303);
      expect(result).toBeNull();
    });

    test("extracts mods from dayzMods", async () => {
      const { GameDig } = require("gamedig");
      GameDig.query.mockResolvedValueOnce({
        ping: 30,
        players: [],
        maxplayers: 60,
        name: "Modded Server",
        raw: {
          numplayers: 0,
          dayzMods: [
            { workshopId: "111", title: "Mod A" },
            { workshopId: "222", title: "Mod B" },
          ],
          tags: ["mod"],
          rules: {},
        },
      });

      const serverQuery = require("../../src/main/serverQuery");
      const result = await serverQuery.queryServerGameDig("1.2.3.4", 2302, 2303);
      expect(result.mods).toHaveLength(2);
      expect(result.mods[0]).toEqual({ id: "111", name: "Mod A" });
      expect(result.mods[1]).toEqual({ id: "222", name: "Mod B" });
    });

    test("detects third person setting from tags", async () => {
      const { GameDig } = require("gamedig");
      GameDig.query.mockResolvedValueOnce({
        ping: 30,
        players: [],
        maxplayers: 60,
        name: "Server",
        raw: { numplayers: 0, dayzMods: null, tags: ["no3rd"], rules: {} },
      });

      const serverQuery = require("../../src/main/serverQuery");
      const result = await serverQuery.queryServerGameDig("1.2.3.4", 2302, 2303);
      expect(result.thirdPerson).toBe(false);
    });

    test("detects modded from tags", async () => {
      const { GameDig } = require("gamedig");
      GameDig.query.mockResolvedValueOnce({
        ping: 30,
        players: [],
        maxplayers: 60,
        name: "Server",
        raw: { numplayers: 0, dayzMods: null, tags: ["mod"], rules: {} },
      });

      const serverQuery = require("../../src/main/serverQuery");
      const result = await serverQuery.queryServerGameDig("1.2.3.4", 2302, 2303);
      expect(result.modded).toBe(true);
    });

    test("extracts time from tags", async () => {
      const { GameDig } = require("gamedig");
      GameDig.query.mockResolvedValueOnce({
        ping: 30,
        players: [],
        maxplayers: 60,
        name: "Server",
        raw: {
          numplayers: 0,
          dayzMods: null,
          tags: ["12:30", "mod"],
          rules: {},
        },
      });

      const serverQuery = require("../../src/main/serverQuery");
      const result = await serverQuery.queryServerGameDig("1.2.3.4", 2302, 2303);
      expect(result.time).toBe("12:30");
    });
  });

  describe("cache operations (error states)", () => {
    let originalElectronVersion;

    beforeEach(() => {
      originalElectronVersion = process.versions.electron;
      Object.defineProperty(process.versions, "electron", {
        value: "1.0.0",
        configurable: true,
      });
    });

    afterEach(() => {
      if (originalElectronVersion === undefined) {
        delete process.versions.electron;
      } else {
        Object.defineProperty(process.versions, "electron", {
          value: originalElectronVersion,
          configurable: true,
        });
      }
    });

    test("recovers from corrupt cache file on load", () => {
      jest.resetModules();

      const mockElectron = { app: { getPath: jest.fn(() => tmpDir) } };
      jest.doMock("electron", () => mockElectron, { virtual: true });

      const cacheFile = require("path").join(tmpDir, "query_port_cache.json");
      fs.writeFileSync(cacheFile, "invalid json");

      const serverQuery = require("../../src/main/serverQuery");
      expect(serverQuery).toBeDefined();
    });

    test("gracefully ignores cache write failures on permission denied", async () => {
      jest.resetModules();

      const mockElectron = { app: { getPath: jest.fn(() => tmpDir) } };
      jest.doMock("electron", () => mockElectron, { virtual: true });

      const mockGameDig = { GameDig: { query: jest.fn() } };
      jest.doMock("gamedig", () => mockGameDig);

      const serverQuery = require("../../src/main/serverQuery");

      mockGameDig.GameDig.query.mockResolvedValueOnce({
        ping: 50,
        players: [],
        maxplayers: 60,
        name: "S",
        raw: { numplayers: 0, dayzMods: null, tags: [], rules: {} },
      });

      const writeSpy = jest
        .spyOn(fs.promises, "open")
        .mockRejectedValue(new Error("EACCES"));

      try {
        const result = await serverQuery.queryServerGameDig("6.6.6.6", 2302, 2303);
        expect(result).toBeTruthy();

        await serverQuery.getCacheWriteQueue();
        expect(writeSpy).toHaveBeenCalled();
      } finally {
        writeSpy.mockRestore();
      }
    });

    test("gracefully ignores cache delete failures on permission denied", async () => {
      jest.resetModules();

      const mockElectron = { app: { getPath: jest.fn(() => tmpDir) } };
      jest.doMock("electron", () => mockElectron, { virtual: true });

      const mockGameDig = { GameDig: { query: jest.fn() } };
      jest.doMock("gamedig", () => mockGameDig);

      const serverQuery = require("../../src/main/serverQuery");

      mockGameDig.GameDig.query.mockResolvedValueOnce({
        ping: 50,
        players: [],
        maxplayers: 60,
        name: "S",
        raw: { numplayers: 0, dayzMods: null, tags: [], rules: {} },
      });

      await serverQuery.queryServerGameDig("6.6.6.6", 2302, 2303);

      await serverQuery.getCacheWriteQueue();

      mockGameDig.GameDig.query.mockRejectedValue(new Error("timeout"));
      const writeSpy = jest
        .spyOn(fs.promises, "open")
        .mockRejectedValue(new Error("EACCES"));

      try {
        await serverQuery.queryServerGameDig("6.6.6.6", 2302);

        await serverQuery.getCacheWriteQueue();
        expect(writeSpy).toHaveBeenCalled();
      } finally {
        writeSpy.mockRestore();
      }
    });

    test("evicts stale cache entries correctly and uses valid ones", async () => {
      jest.resetModules();

      const mockElectron = { app: { getPath: jest.fn(() => tmpDir) } };
      jest.doMock("electron", () => mockElectron, { virtual: true });

      const mockGameDig = { GameDig: { query: jest.fn() } };
      jest.doMock("gamedig", () => mockGameDig);

      const cacheFile = require("path").join(tmpDir, "query_port_cache.json");
      const now = Date.now();
      fs.writeFileSync(
        cacheFile,
        JSON.stringify({
          timestamp: now,
          entries: {
            "7.7.7.7:2302": {
              port: 27015,
              timestamp: now - 31 * 24 * 60 * 60 * 1000,
            }, // Stale
            "8.8.8.8:2302": { port: 27016, timestamp: now - 1000 }, // Valid
          },
        }),
      );

      const serverQuery = require("../../src/main/serverQuery");

      mockGameDig.GameDig.query.mockRejectedValue(new Error("timeout"));
      await serverQuery.queryServerGameDig("7.7.7.7", 2302);
      expect(mockGameDig.GameDig.query).not.toHaveBeenCalledWith(
        expect.objectContaining({ port: 27015 }),
      );

      mockGameDig.GameDig.query.mockClear();
      mockGameDig.GameDig.query.mockRejectedValue(new Error("timeout"));

      await serverQuery.queryServerGameDig("8.8.8.8", 2302);
      expect(mockGameDig.GameDig.query).toHaveBeenCalledWith(
        expect.objectContaining({ port: 27016 }),
      );
    });
  });

  describe("port candidate selection", () => {
    // serverQuery chooses its cache dir via process.versions.electron, which is
    // unset under Jest — force the electron branch so tests use the mocked
    // userData path (tmpDir) instead of the real ~/.config/dzlinux.
    let originalElectronVersion;

    beforeEach(() => {
      originalElectronVersion = process.versions.electron;
      Object.defineProperty(process.versions, "electron", {
        value: "1.0.0",
        configurable: true,
      });
    });

    afterEach(() => {
      if (originalElectronVersion === undefined) {
        delete process.versions.electron;
      } else {
        Object.defineProperty(process.versions, "electron", {
          value: originalElectronVersion,
          configurable: true,
        });
      }
    });

    const onlineState = {
      connect: "192.0.2.1:2302",
      ping: 42,
      players: [{ name: "p1" }],
      maxplayers: 60,
      name: "S",
      raw: { numplayers: 1, dayzMods: null, tags: [], rules: {} },
    };

    function loadFreshServerQuery() {
      jest.resetModules();
      const mockElectron = { app: { getPath: jest.fn(() => tmpDir) } };
      jest.doMock("electron", () => mockElectron, { virtual: true });
      const mockGameDig = { GameDig: { query: jest.fn() } };
      jest.doMock("gamedig", () => mockGameDig);
      const serverQuery = require("../../src/main/serverQuery");
      return { serverQuery, mockGameDig };
    }

    async function seedCacheFile(entries) {
      await fs.promises.writeFile(
        path.join(tmpDir, "query_port_cache.json"),
        JSON.stringify({ timestamp: Date.now(), entries }),
      );
    }

    function triedPorts(mockGameDig) {
      return mockGameDig.GameDig.query.mock.calls.map((call) => call[0].port);
    }

    test("discards conflicting or unconfirmed ports before accepting and caching a server's mods", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      await seedCacheFile({ "1.2.3.4:2402": { port: 27015, timestamp: Date.now() } });
      mockGameDig.GameDig.query.mockImplementation(async ({ port }) => {
        if (port === 2402) throw new Error("offline");
        const advertised = port === 2404 ? 2402 : port === 2403 ? undefined : port;
        return { ...onlineState, connect: `1.2.3.4:${advertised ?? port}`,
          raw: { gamePort: advertised, dayzMods: [{ workshopId: String(port), title: "Test mod" }] } };
      });
      const result = await serverQuery.queryServerGameDig("1.2.3.4", 2402, 2302, undefined, { requireMods: true });
      expect(triedPorts(mockGameDig)).toEqual([2302, 27015, 2402, 2403, 2404]);
      expect(result).toMatchObject({ queryPort: 2404, mods: [{ id: "2404", name: "Test mod" }] });
      await serverQuery.getCacheWriteQueue();
      const cache = JSON.parse(await fs.promises.readFile(path.join(tmpDir, "query_port_cache.json"), "utf8"));
      expect(cache.entries["1.2.3.4:2402"].port).toBe(2404);
    });

    test("matchesGamePort honors saved endpoint advertisedGamePort while keeping discovered endpoints checked against public port", () => {
      const { matchesGamePort } = require("../../src/shared/queryPort");
      const mapping = { queryPort: 27017, advertisedGamePort: 2302 };
      expect(matchesGamePort({ raw: { gamePort: 2302 }, connect: "1.2.3.4:2302" }, 2402, 27017, 27017, mapping)).toBe(true);
      expect(matchesGamePort({ raw: { gamePort: 9999 }, connect: "1.2.3.4:9999" }, 2402, 27017, 27017, mapping)).toBe(false);
      expect(matchesGamePort({ raw: { gamePort: 2302 }, connect: "1.2.3.4:2302" }, 2402, 2403, 27017, mapping)).toBe(false);
      expect(matchesGamePort({ raw: { gamePort: 2402 }, connect: "1.2.3.4:2402" }, 2402, 2403, 27017, mapping)).toBe(true);
    });

    test("a local forwarding rule survives query cache rewrites and applies only to its server", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      await fs.promises.writeFile(path.join(tmpDir, "custom_servers.json"), JSON.stringify([
        { ip: "1.2.3.4", port: 2402, queryPort: 27017, advertisedGamePort: 2302 },
      ]));
      mockGameDig.GameDig.query.mockResolvedValue({
        ...onlineState,
        connect: "1.2.3.4:2302",
        raw: { gamePort: 2302, dayzMods: [{ workshopId: "42", title: "Forwarded Mod" }] },
      });
      const result = await serverQuery.queryServerGameDig("1.2.3.4", 2402, 27017, undefined, { requireMods: true });
      expect(triedPorts(mockGameDig)).toEqual([27017]);
      expect(result).toMatchObject({ queryPort: 27017, mods: [{ id: "42", name: "Forwarded Mod" }] });
      await serverQuery.getCacheWriteQueue();
      const cache = JSON.parse(await fs.promises.readFile(path.join(tmpDir, "query_port_cache.json"), "utf8"));
      expect(cache.entries["1.2.3.4:2402"]).not.toHaveProperty("advertisedGamePort");
      expect(await serverQuery.pingServer("1.2.3.4", 2502, 27017)).toBeNull();
      const reloaded = loadFreshServerQuery();
      reloaded.mockGameDig.GameDig.query.mockResolvedValue({ ...onlineState, raw: { gamePort: 2302 } });
      expect(await reloaded.serverQuery.pingServer("1.2.3.4", 2402)).toMatchObject({ queryPort: 27017 });
    });

    test("exhausting discovery does not turn a mismatch into a forwarding rule", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      mockGameDig.GameDig.query.mockImplementation(async ({ port }) => {
        if (port === 27017) {
          return {
            ...onlineState,
            connect: "1.2.3.4:2302",
            raw: { gamePort: 2302, dayzMods: [{ workshopId: "1559212036", title: "CF" }] },
          };
        }
        throw new Error("offline");
      });

      const result = await serverQuery.queryServerGameDig("1.2.3.4", 2402, 27017, undefined, { requireMods: true });
      expect(triedPorts(mockGameDig)).toEqual([27017, 2402, 2403, 2404, 2405, 27016]);
      expect(result).toBeNull();
      mockGameDig.GameDig.query.mockClear();
      const pingResult = await serverQuery.pingServer("1.2.3.4", 2402, 27017);
      expect(triedPorts(mockGameDig)).toEqual([27017]);
      expect(pingResult).toBeNull();
    });

    test.each([false, true])("a browser ping cannot redirect Connect to a neighbor (legacy cache %s)", async seeded => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      if (seeded) await seedCacheFile({
        "192.0.2.12:2402": { port: 27017, advertisedGamePort: 2302, timestamp: Date.now() },
      });
      mockGameDig.GameDig.query.mockImplementation(async ({ port }) => {
        if (port === 27017) return { ...onlineState, raw: { gamePort: 2302, dayzMods: [{ workshopId: "111" }] } };
        if (port === 2404) return { ...onlineState, raw: { gamePort: 2402, dayzMods: [{ workshopId: "222" }] } };
        throw new Error("offline");
      });
      expect(await serverQuery.pingServer("192.0.2.12", 2402, 27017)).toBeNull();
      const result = await serverQuery.queryServerGameDig("192.0.2.12", 2402, 27017, undefined, { requireMods: true });
      expect(result).toMatchObject({ queryPort: 2404, mods: [{ id: "222" }] });
      await serverQuery.getCacheWriteQueue();
      const cache = JSON.parse(await fs.promises.readFile(path.join(tmpDir, "query_port_cache.json"), "utf8"));
      expect(cache.entries["192.0.2.12:2402"]).toEqual({ port: 2404, timestamp: expect.any(Number) });
    });

    test("canonicalizes legacy cache keys and picks the newest valid duplicate", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      const now = Date.now();
      await seedCacheFile({
        broken: null,
        "EXAMPLE.ORG:02402": { port: 28888, timestamp: now },
        "example.org:2402": { port: 28889, timestamp: now - 1 },
        "[0:0:0:0:0:0:0:1]:2402": { port: 28890, timestamp: now },
      });
      mockGameDig.GameDig.query.mockResolvedValue({ ...onlineState, raw: { gamePort: 2402 } });
      await serverQuery.pingServer("EXAMPLE.ORG", 2402);
      await serverQuery.pingServer("::1", 2402);
      expect(triedPorts(mockGameDig)).toEqual([28888, 28890]);
    });

    test.each([
      ["::ffff:127.0.0.1", "127.0.0.1"],
      ["0:0:0:0:0:FFFF:c000:0201", "192.0.2.1"],
      ["::1", "::1"],
      ["fe80::1%MyNic", "fe80::1%MyNic"],
    ])("queries %s over the appropriate IP transport", async (input, host) => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      mockGameDig.GameDig.query.mockResolvedValue(onlineState);
      await serverQuery.pingServer(input, 2302, 2303);
      expect(mockGameDig.GameDig.query).toHaveBeenCalledWith(expect.objectContaining({ host }));
      await serverQuery.getCacheWriteQueue();
    });

    test("status sweeps omit expensive details and retain the reported population", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      mockGameDig.GameDig.query.mockResolvedValue({ ...onlineState, players: [], numplayers: 37 });
      const result = await serverQuery.pingServer("1.2.3.4", 2302, 2303);
      expect(result.players).toBe(37);
      expect(mockGameDig.GameDig.query).toHaveBeenCalledWith(expect.objectContaining({
        requestRules: false, requestPlayers: false, attemptTimeout: 2000, socketTimeout: 1000,
      }));
      await serverQuery.getCacheWriteQueue();
    });

    test("an offline hosted server costs one short attempt during the initial sweep", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      mockGameDig.GameDig.query.mockRejectedValue(new Error("timeout"));
      expect(await serverQuery.pingServer("1.2.3.4", 2302, 2303)).toBeNull();
      expect(triedPorts(mockGameDig)).toEqual([2303]);
    });

    test("sweeps prefer a recovered cached port over a stale hosted port", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      await seedCacheFile({ "1.2.3.4:2302": { port: 27015, timestamp: Date.now() } });
      mockGameDig.GameDig.query.mockResolvedValue(onlineState);
      await serverQuery.pingServer("1.2.3.4", 2302, 2303);
      expect(triedPorts(mockGameDig)).toEqual([27015]);
    });

    test("manual detailed queries still fetch mods and perform full port discovery", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      mockGameDig.GameDig.query.mockRejectedValueOnce(new Error("timeout"))
        .mockRejectedValueOnce(new Error("timeout"))
        .mockResolvedValue({ ...onlineState, raw: { dayzMods: [{ workshopId: "123", title: "Mod" }] } });
      expect(await serverQuery.queryServerGameDig("1.2.3.4", 2302, 27015))
        .toMatchObject({ mods: [{ id: "123", name: "Mod" }] });
      expect(triedPorts(mockGameDig)).toEqual([27015, 2302, 2303]);
      expect(mockGameDig.GameDig.query).toHaveBeenLastCalledWith(expect.objectContaining({
        requestRules: true, requestPlayers: false, attemptTimeout: 10000,
      }));
      await serverQuery.getCacheWriteQueue();
    });

    test("connect queries continue past a response without rules and accept a confirmed empty list", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      mockGameDig.GameDig.query
        .mockResolvedValueOnce({ ...onlineState, raw: {} })
        .mockResolvedValueOnce({ ...onlineState, raw: { dayzMods: {} } });
      const result = await serverQuery.queryServerGameDig("1.2.3.4", 2302, 27015, undefined, { requireMods: true });
      expect(result).toMatchObject({ queryPort: 2302, mods: [] });
      expect(triedPorts(mockGameDig)).toEqual([27015, 2302]);
      await serverQuery.getCacheWriteQueue();
    });

    test("tries CDN and cached ports before scanning fallbacks", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      await seedCacheFile({
        "1.2.3.4:2302": { port: 27015, timestamp: Date.now() },
      });
      mockGameDig.GameDig.query.mockRejectedValue(new Error("timeout"));

      const result = await serverQuery.queryServerGameDig("1.2.3.4", 2302, 2303);

      expect(result).toBeNull();
      expect(triedPorts(mockGameDig)).toEqual([2303, 27015, 2302, 2304, 2305, 27016]);
    });

    test("scans game port, offsets +1/+2/+3, then 27016 when no port is known", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      mockGameDig.GameDig.query.mockRejectedValue(new Error("timeout"));

      await serverQuery.queryServerGameDig("2.2.2.2", 2302);

      expect(triedPorts(mockGameDig)).toEqual([2302, 2303, 2304, 2305, 27016]);
    });

    test("deduplicates the 27016 fallback when it appears in the offsets", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      mockGameDig.GameDig.query.mockRejectedValue(new Error("timeout"));

      await serverQuery.queryServerGameDig("2.2.2.2", 27015);

      expect(triedPorts(mockGameDig)).toEqual([27015, 27016, 27017, 27018]);
    });

    test("ignores out-of-range CDN queryPorts", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      mockGameDig.GameDig.query.mockRejectedValue(new Error("timeout"));

      await serverQuery.queryServerGameDig("3.3.3.3", 2302, 70000);

      expect(triedPorts(mockGameDig)).toEqual([2302, 2303, 2304, 2305, 27016]);
    });

    test("evicts a stale cached port and scans fallbacks in the same call", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      await seedCacheFile({
        "4.4.4.4:2302": { port: 27015, timestamp: Date.now() },
      });
      mockGameDig.GameDig.query.mockRejectedValue(new Error("timeout"));

      await serverQuery.queryServerGameDig("4.4.4.4", 2302);
      expect(triedPorts(mockGameDig)).toEqual([27015, 2302, 2303, 2304, 2305, 27016]);

      mockGameDig.GameDig.query.mockClear();
      await serverQuery.queryServerGameDig("4.4.4.4", 2302);
      expect(triedPorts(mockGameDig)).toEqual([2302, 2303, 2304, 2305, 27016]);
    });


    test("recovers from a stale supplied port and persists the working fallback", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      mockGameDig.GameDig.query.mockImplementation(({ port }) => port === 2303
        ? Promise.resolve(onlineState) : Promise.reject(new Error("timeout")));
      expect(await serverQuery.queryServerGameDig("9.8.7.6", 2302, 27015)).toMatchObject({ ping: 42 });
      expect(triedPorts(mockGameDig)).toEqual([27015, 2302, 2303]);
      await serverQuery.getCacheWriteQueue();
      const cache = JSON.parse(await fs.promises.readFile(path.join(tmpDir, "query_port_cache.json"), "utf8"));
      expect(cache.entries["9.8.7.6:2302"].port).toBe(2303);
    });

    test("cancellation stops fallback attempts", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      const controller = new AbortController();
      mockGameDig.GameDig.query.mockImplementation(async () => {
        controller.abort();
        throw new Error("timeout");
      });
      expect(await serverQuery.queryServerGameDig("9.8.7.6", 2302, 27015, controller.signal)).toBeNull();
      expect(triedPorts(mockGameDig)).toEqual([27015]);
    });

    test("the main-process limit spans callers and drops cancelled queued requests", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      const finish = [];
      let markStarted;
      const started = new Promise(resolve => { markStarted = resolve; });
      mockGameDig.GameDig.query.mockImplementation(() => new Promise(resolve => {
        finish.push(resolve);
        if (finish.length === 10) markStarted();
      }));
      const controllers = Array.from({ length: 15 }, () => new AbortController());
      const requests = controllers.map((controller, index) =>
        serverQuery.queryServerGameDig(`10.0.0.${index + 1}`, 2302, 2303, controller.signal));
      await started;
      try {
        expect(mockGameDig.GameDig.query).toHaveBeenCalledTimes(10);
      } finally {
        controllers.forEach(controller => controller.abort());
        finish.forEach(resolve => resolve(onlineState));
      }
      expect(await Promise.all(requests)).toEqual(Array(15).fill(null));
      expect(mockGameDig.GameDig.query).toHaveBeenCalledTimes(10);
    });

    test("persists the working query port to the cache file", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      mockGameDig.GameDig.query.mockImplementation(({ port }) =>
        port === 2303
          ? Promise.resolve(onlineState)
          : Promise.reject(new Error("timeout")),
      );

      const result = await serverQuery.queryServerGameDig("5.5.5.5", 2302, 2303);

      expect(result).toBeTruthy();
      expect(mockGameDig.GameDig.query).toHaveBeenCalledTimes(1);
      await serverQuery.getCacheWriteQueue();
      const written = JSON.parse(
        fs.readFileSync(path.join(tmpDir, "query_port_cache.json"), "utf8"),
      );
      expect(written.entries["5.5.5.5:2302"].port).toBe(2303);
    });

    test("falls back to raw.numplayers when the players array is missing", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      mockGameDig.GameDig.query.mockResolvedValue({
        ...onlineState,
        players: null,
        raw: { numplayers: 7, dayzMods: null, tags: [], rules: {} },
      });

      const result = await serverQuery.queryServerGameDig("6.6.6.6", 2302, 2303);

      expect(result.players).toBe(7);
    });

    test("falls back to raw.rules.island when state.map is empty", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      mockGameDig.GameDig.query.mockResolvedValue({
        ...onlineState,
        map: "",
        raw: {
          numplayers: 1,
          dayzMods: null,
          tags: [],
          rules: { island: "chernarusplus" },
        },
      });

      const result = await serverQuery.queryServerGameDig("6.6.6.6", 2302, 2303);

      expect(result.map).toBe("chernarusplus");
    });

    test("caps the cache at 5000 entries, evicting the oldest", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      const entries = {};
      for (let i = 0; i < 5000; i++) {
        entries[`s${String(i).padStart(5, "0")}.example:2302`] = {
          port: 27015,
          timestamp: Date.now(),
        };
      }
      await seedCacheFile(entries);
      mockGameDig.GameDig.query.mockResolvedValue(onlineState);

      await serverQuery.queryServerGameDig("newsrv", 2302);
      await serverQuery.getCacheWriteQueue();

      const written = JSON.parse(
        fs.readFileSync(path.join(tmpDir, "query_port_cache.json"), "utf8"),
      );
      expect(Object.keys(written.entries)).toHaveLength(5000);
      expect(written.entries["s00000.example:2302"]).toBeUndefined();
      expect(written.entries["s04999.example:2302"]).toBeDefined();
      expect(written.entries["newsrv:2302"].port).toBe(2302);
    });

    test("coalesces rapid cache saves into a single debounced write", async () => {
      const { serverQuery, mockGameDig } = loadFreshServerQuery();
      mockGameDig.GameDig.query.mockResolvedValue(onlineState);
      const renameSpy = jest.spyOn(fs.promises, "rename");

      try {
        await serverQuery.queryServerGameDig("7.7.7.7", 2302, 2303);
        await serverQuery.queryServerGameDig("7.7.7.8", 2302, 2303);
        await serverQuery.getCacheWriteQueue();

        expect(renameSpy).toHaveBeenCalledTimes(1);
        const written = JSON.parse(
          fs.readFileSync(path.join(tmpDir, "query_port_cache.json"), "utf8"),
        );
        expect(written.entries["7.7.7.7:2302"].port).toBe(2303);
        expect(written.entries["7.7.7.8:2302"].port).toBe(2303);
      } finally {
        renameSpy.mockRestore();
      }
    });
  });
});
