const _fs = require("fs");
const _path = require("path");
const _os = require("os");

describe("servers", () => {
  beforeEach(() => {
    jest.resetModules();
    _fs.rmSync("/tmp/dzlinux-test-data", { recursive: true, force: true });

    jest.doMock(
      "electron",
      () => ({
        app: { getPath: jest.fn(() => "/tmp/dzlinux-test-data") },
      }),
      { virtual: true },
    );
  });

  describe("filterValidSourceServers", () => {
    test("normalizes optional metadata and ignores derived fields in source entries", () => {
      const { filterValidSourceServers } = require("../../src/main/servers");
      expect(filterValidSourceServers([{
        ip: "192.0.2.20", port: 2302, name: "Test server", country: ["GB"], map: 42,
        mods: [null, { id: 12, name: "CF" }, { id: "invalid" }],
        password: false, id: "override", failedPing: true,
      }])).toEqual([{
        ip: "192.0.2.20", port: 2302, name: "Test server", mods: [{ id: "12", name: "CF" }], password: false,
      }]);
    });
    test("drops entries with invalid addresses or mod lists", () => {
      jest.spyOn(console, "warn").mockImplementation(() => {});
      const servers = require("../../src/main/servers");
      const good = { ip: "1.2.3.4", port: 2302, mods: [] };
      const result = servers.filterValidSourceServers([
        good,
        { port: 2302 },
        { ip: 12345, port: 2302 },
        { ip: "1.2.3.4", port: "abc" },
        { ip: "1.2.3.4", port: 2302, queryPort: 70000 },
        { ip: "1.2.3.4", port: 2302, mods: "123" },
        null,
      ]);
      expect(result).toEqual([good]);
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("Skipped 6"));
      console.warn.mockRestore();
    });

    test("treats a query port of 0 or empty string as no query port", () => {
      const servers = require("../../src/main/servers");
      expect(
        servers.filterValidSourceServers([
          { ip: "1.2.3.4", port: 2302, queryPort: 0 },
          { ip: "1.2.3.5", port: 2302, queryPort: "" },
        ]),
      ).toEqual([
        { ip: "1.2.3.4", port: 2302, queryPort: null },
        { ip: "1.2.3.5", port: 2302, queryPort: null },
      ]);
    });

    test("drops non-string names but keeps missing ones", () => {
      jest.spyOn(console, "warn").mockImplementation(() => {});
      const servers = require("../../src/main/servers");
      const unnamed = { ip: "1.2.3.4", port: 2302 };
      const nullName = { ip: "1.2.3.5", port: 2302, name: null };
      expect(
        servers.filterValidSourceServers([
          unnamed,
          nullName,
          { ip: "1.2.3.6", port: 2302, name: 123 },
        ]),
      ).toEqual([unnamed, nullName]);
      console.warn.mockRestore();
    });
  });

  describe("axiosGetWithRetry", () => {
    test("returns data on first attempt", async () => {
      const mockAxios = { get: jest.fn().mockResolvedValue({ data: "ok" }) };
      jest.doMock("axios", () => mockAxios);

      const servers = require("../../src/main/servers");
      const result = await servers.axiosGetWithRetry("https://example.com");
      expect(result.data).toBe("ok");
      expect(mockAxios.get).toHaveBeenCalledTimes(1);
    });

    test("retries on failure and succeeds", async () => {
      const mockAxios = {
        get: jest
          .fn()
          .mockRejectedValueOnce(new Error("timeout"))
          .mockResolvedValueOnce({ data: "ok" }),
      };
      jest.doMock("axios", () => mockAxios);

      const servers = require("../../src/main/servers");
      const result = await servers.axiosGetWithRetry(
        "https://example.com",
        {},
        2,
      );
      expect(result.data).toBe("ok");
      expect(mockAxios.get).toHaveBeenCalledTimes(2);
    });

    test("throws after all retries exhausted", async () => {
      const mockAxios = {
        get: jest.fn().mockRejectedValue(new Error("timeout")),
      };
      jest.doMock("axios", () => mockAxios);

      const servers = require("../../src/main/servers");
      await expect(
        servers.axiosGetWithRetry("https://example.com", {}, 2),
      ).rejects.toThrow("timeout");
      expect(mockAxios.get).toHaveBeenCalledTimes(2);
    });
  });

  describe("fetchDayZServers", () => {
    test.each(["cached", "downloaded", "unavailable", "offline"])(
      "shares one monetization lookup between the directory and unlisted favorites (%s)",
      async mode => {
        const directory = "/tmp/dzlinux-test-data";
        const cacheFile = _path.join(directory, "monetization_cache.json");
        const ips = ["192.0.2.1:2302", "192.0.2.2:2302"];
        _fs.mkdirSync(directory, { recursive: true });
        _fs.writeFileSync(_path.join(directory, "settings.json"), JSON.stringify({
          favorites: [{ ip: "192.0.2.2", port: 2302 }], enableTrustScore: false,
        }));
        if (mode === "cached") {
          _fs.writeFileSync(cacheFile, JSON.stringify({ timestamp: Date.now(), ips }));
        }
        const get = jest.fn(async url => {
          if (mode !== "offline" && url.endsWith("hosted_servers.json")) {
            return { data: [{ ip: "192.0.2.1", port: 2302 }] };
          }
          if (mode === "downloaded" && url.endsWith("monetized_ips.json")) return { data: ips };
          throw Object.assign(new Error("unavailable"), { response: { status: 403 } });
        });
        jest.doMock("axios", () => ({ get }));
        const { fetchDayZServers } = require("../../src/main/servers");
        const read = jest.spyOn(_fs.promises, "readFile");
        const log = jest.spyOn(console, "log").mockImplementation(() => {});
        try {
          const { servers } = await fetchDayZServers();
          expect(read.mock.calls.filter(([file]) => file === cacheFile)).toHaveLength(1);
          expect(log.mock.calls.filter(([line]) => line.startsWith("Using cached monetization list")))
            .toHaveLength(mode === "cached" ? 1 : 0);
          const requests = get.mock.calls.filter(([url]) => !url.endsWith("hosted_servers.json"));
          expect(requests).toHaveLength({ cached: 0, downloaded: 1, unavailable: 2, offline: 0 }[mode]);
          expect(servers[0].isFavoritePlaceholder).toBe(true);
          expect(servers).toHaveLength(mode === "offline" ? 1 : 2);
          for (const server of servers) {
            expect(Boolean(server.monetized)).toBe(mode === "cached" || mode === "downloaded");
          }
        } finally {
          read.mockRestore();
          log.mockRestore();
        }
      },
    );

    test.each(["fresh", "rebuilt", "offline"])("applies the newest mod requirements to canonical addresses in a %s directory", async mode => {
      const directory = "/tmp/dzlinux-test-data";
      await _fs.promises.mkdir(directory, { recursive: true });
      const write = (file, data) => _fs.promises.writeFile(_path.join(directory, file), JSON.stringify(data));
      const servers = [
        { ip: "DAYZ.example", port: "02302", mods: [{ id: "11", name: "Old" }] },
        { ip: "dayz.example", port: 2302, mods: [{ id: "11", name: "Old" }] },
        { ip: "dayz.example", port: 2402 },
      ];
      if (mode !== "rebuilt") await write("server_cache.json", {
        schemaVersion: 2, timestamp: Date.now() - (mode === "fresh" ? 0 : 360000), servers,
      });
      await write("mods_metadata_cache.json", { entries: {
        "DAYZ.example:02302": { timestamp: Date.now(), mods: [], modded: false },
        "dayz.example:2302": { timestamp: Date.now() - 600, mods: [{ id: "11" }], modded: true },
        "dayz.example:2402": { timestamp: Date.now(), mods: [{ id: "22", name: "Current" }], modded: true },
      } });
      jest.doMock("axios", () => ({ get: jest.fn(async url => {
        if (mode === "offline") throw Object.assign(new Error("unavailable"), { response: { status: 403 } });
        return { data: url.endsWith("hosted_servers.json") ? servers : [] };
      }) }));
      const result = await require("../../src/main/servers").fetchDayZServers();
      expect(result.hostedAvailable).toBe(mode !== "offline");
      expect(result.servers).toEqual([
        expect.objectContaining({ ip: "dayz.example", port: 2302, mods: [], modded: false, hasQueriedMods: true }),
        expect.objectContaining({ ip: "dayz.example", port: 2402, mods: [{ id: "22", name: "Current" }], modded: true, hasQueriedMods: true }),
      ]);
    });

    test.each([
      ["a null entry", [null], 0],
      ["a non-array string", "invalid favorites", 0],
      ["a non-array object", { length: 1 }, 0],
      ["mixed valid and invalid entries", [null, {}, false, { ip: "bad address", port: 2302 }, { ip: "3.4.5.6", port: true }, { ip: "4.5.6.7", port: 2302, queryPort: "bad" }, { ip: "3.4.5.6", port: 2302 }], 1],
      ["mixed legacy entries", [null, "3.4.5.6:2302", "invalid"], 1],
      ["duplicate entries", [null, { ip: "3.4.5.6", port: 2302 }, "3.4.5.6:2302"], 1],
    ])("keeps hosted and custom servers when Favorites contains %s", async (_label, favorites, placeholderCount) => {
      const directory = "/tmp/dzlinux-test-data";
      _fs.mkdirSync(directory, { recursive: true });
      const settingsFile = _path.join(directory, "settings.json");
      const original = JSON.stringify({ favorites, modDirectory: "/workshop", enableTrustScore: false });
      _fs.writeFileSync(settingsFile, original);
      _fs.writeFileSync(_path.join(directory, "custom_servers.json"), JSON.stringify([{ ip: "2.3.4.5", port: 2302, name: "Local server" }]));
      jest.doMock("axios", () => ({ get: jest.fn(async url => ({
        data: url.endsWith("hosted_servers.json") ? [{ ip: "1.2.3.4", port: 2302, name: "Hosted server" }] : [],
      })) }));

      const servers = require("../../src/main/servers");
      const batch = jest.fn();
      const { servers: result, hostedAvailable } = await servers.fetchDayZServers(batch);
      expect(hostedAvailable).toBe(true);
      expect(result).toHaveLength(2 + placeholderCount);
      expect(result).toEqual(expect.arrayContaining([
        expect.objectContaining({ ip: "1.2.3.4", name: "Hosted server" }),
        expect.objectContaining({ ip: "2.3.4.5", name: "Local server" }),
      ]));
      expect(batch).toHaveBeenCalledWith(result, undefined);
      expect(_fs.readFileSync(settingsFile, "utf8")).toBe(original);
      const { servers: cached } = await servers.fetchDayZServers();
      const measurements = entries => entries.map(({ ip, port, name, reportedPlayers, reportedCapacity }) => ({ ip, port, name, reportedPlayers, reportedCapacity }));
      expect(measurements(cached)).toEqual(measurements(result));
      expect(cached.filter(entry => entry.isFavoritePlaceholder)).toHaveLength(placeholderCount);
      expect(result.every(entry => entry.reportedPlayers === null && entry.reportedCapacity === null)).toBe(true);
    });

    test.each([
      ["old display-only cache", {}, null, null],
      ["explicit unknown values", { reportedPlayers: null, reportedCapacity: null }, null, null],
      ["a reported empty server", { reportedPlayers: 0, reportedCapacity: 60 }, 0, 60],
      ["reported values differing from display defaults", { reportedPlayers: 17, reportedCapacity: 80 }, 17, 80],
    ])("retains measurement provenance in %s", async (_label, reported, reportedPlayers, reportedCapacity) => {
      const directory = "/tmp/dzlinux-test-data";
      _fs.mkdirSync(directory, { recursive: true });
      _fs.writeFileSync(_path.join(directory, "server_cache.json"), JSON.stringify({
        schemaVersion: 2, timestamp: Date.now(),
        servers: [{ ip: "1.2.3.4", port: 2302, name: "Cached server", players: 0, maxPlayers: 60, ...reported }],
      }));
      const { servers: result } = await require("../../src/main/servers").fetchDayZServers();
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({ players: 0, maxPlayers: 60, reportedPlayers, reportedCapacity });
    });

    test("reports an outage and uses the last good cache when both sources fail", async () => {
      const failure = Object.assign(new Error("fail"), { response: { status: 403 } });
      const mockAxios = { get: jest.fn().mockRejectedValue(failure) };
      jest.doMock("axios", () => mockAxios);

      const directory = "/tmp/dzlinux-test-data";
      const cacheFile = _path.join(directory, "server_cache.json");
      const previousCache = JSON.stringify({
        schemaVersion: 2, timestamp: Date.now() - 6 * 60 * 1000,
        servers: [{ ip: "1.2.3.4", port: 2302 }],
      });
      _fs.mkdirSync(directory, { recursive: true });
      _fs.writeFileSync(cacheFile, previousCache);
      _fs.writeFileSync(_path.join(directory, "custom_servers.json"), JSON.stringify([{ ip: "2.3.4.5", port: 2302 }]));

      const servers = require("../../src/main/servers");
      await expect(servers.fetchDayZServers()).resolves.toMatchObject({
        hostedAvailable: false, servers: [expect.objectContaining({ ip: "1.2.3.4" })],
      });
      expect(mockAxios.get).toHaveBeenCalledTimes(2);
      expect(_fs.readFileSync(cacheFile, "utf8")).toBe(previousCache);
    });

    test("shows local servers on an offline first run without caching a partial list", async () => {
      const directory = "/tmp/dzlinux-test-data";
      _fs.mkdirSync(directory, { recursive: true });
      _fs.writeFileSync(_path.join(directory, "custom_servers.json"), JSON.stringify([{ ip: "2.3.4.5", port: 2302 }]));
      const failure = Object.assign(new Error("fail"), { response: { status: 403 } });
      jest.doMock("axios", () => ({ get: jest.fn().mockRejectedValue(failure) }));

      const servers = require("../../src/main/servers");
      await expect(servers.fetchDayZServers()).resolves.toMatchObject({
        hostedAvailable: false, servers: [expect.objectContaining({ ip: "2.3.4.5" })],
      });
      expect(_fs.existsSync(_path.join(directory, "server_cache.json"))).toBe(false);
    });

    test("fetches servers from primary CDN", async () => {
      const mockServers = [{ ip: "1.2.3.4", port: 2302, name: "Test Server" }];
      const mockAxios = {
        get: jest
          .fn()
          .mockResolvedValueOnce({ data: mockServers })
          .mockResolvedValueOnce({ data: "<html></html>" }),
      };
      jest.doMock("axios", () => mockAxios);

      const servers = require("../../src/main/servers");
      const batchSpy = jest.fn();
      const { servers: result } = await servers.fetchDayZServers(batchSpy);

      expect(result.length).toBeGreaterThanOrEqual(1);
      expect(batchSpy).toHaveBeenCalled();
      await new Promise((r) => setTimeout(r, 100));
    });

    test("falls back to GitHub CDN when primary fails", async () => {
      const mockServers = [
        { ip: "5.6.7.8", port: 2302, name: "Fallback Server" },
      ];
      const mockAxios = {
        get: jest
          .fn()
          .mockRejectedValueOnce(new Error("CDN fail"))
          .mockRejectedValueOnce(new Error("CDN fail"))
          .mockResolvedValueOnce({ data: mockServers })
          .mockResolvedValueOnce({ data: "<html></html>" }),
      };
      jest.doMock("axios", () => mockAxios);

      const servers = require("../../src/main/servers");
      const { servers: result } = await servers.fetchDayZServers();
      expect(result.length).toBeGreaterThanOrEqual(1);
      await new Promise((r) => setTimeout(r, 100));
    });

    test.each([["object", {}], ["empty array", []], ["invalid rows", [{ name: "Missing address" }]]])("tries GitHub when the primary returns %s", async (_description, invalid) => {
      const hosted = { ip: "5.6.7.8", port: 2302, name: "Fallback Server" };
      const get = jest.fn(async (url) => ({
        data: !url.endsWith("hosted_servers.json") ? [] : url.includes("jsdelivr.net") ? invalid : [hosted],
      }));
      jest.doMock("axios", () => ({ get }));

      const servers = require("../../src/main/servers");
      await expect(servers.fetchDayZServers()).resolves.toMatchObject({
        hostedAvailable: true, servers: [expect.objectContaining(hosted)],
      });
    });

    test("preserves the last good cache when both hosted sources return an empty list", async () => {
      const directory = "/tmp/dzlinux-test-data";
      const cacheFile = _path.join(directory, "server_cache.json");
      const previousCache = JSON.stringify({
        schemaVersion: 2, timestamp: Date.now() - 6 * 60 * 1000,
        servers: [{ ip: "1.2.3.4", port: 2302, name: "Cached Server" }],
      });
      _fs.mkdirSync(directory, { recursive: true });
      _fs.writeFileSync(cacheFile, previousCache);
      jest.doMock("axios", () => ({ get: jest.fn(async () => ({ data: [] })) }));

      const servers = require("../../src/main/servers");
      await expect(servers.fetchDayZServers()).resolves.toMatchObject({
        hostedAvailable: false,
        servers: [expect.objectContaining({ ip: "1.2.3.4", name: "Cached Server" })],
      });
      expect(_fs.readFileSync(cacheFile, "utf8")).toBe(previousCache);
    });

    test("R09: warm cache reflects favorite additions/removals and trust score toggles without refetching hosted list", async () => {
      const directory = "/tmp/dzlinux-test-data";
      _fs.mkdirSync(directory, { recursive: true });
      const settingsFile = _path.join(directory, "settings.json");
      const cacheFile = _path.join(directory, "server_cache.json");

      _fs.writeFileSync(
        settingsFile,
        JSON.stringify({
          favorites: [{ ip: "9.9.9.9", port: 2302, name: "Fav One" }],
          modDirectory: "/workshop",
          enableTrustScore: false,
        }),
      );
      _fs.writeFileSync(
        _path.join(directory, "custom_servers.json"),
        JSON.stringify([{ ip: "2.3.4.5", port: 2302, name: "Local server" }]),
      );

      const mockGet = jest.fn(async (url) => {
        if (url.endsWith("hosted_servers.json")) {
          return {
            data: [{ ip: "1.2.3.4", port: 2302, name: "Hosted server" }],
          };
        }
        if (url.endsWith("monetized_ips.json")) {
          return { data: ["1.2.3.4:2302", "9.9.9.9:2302", "8.8.8.8:2402"] };
        }
        if (url.endsWith("verified_ips.json")) {
          return {
            data: {
              verified_servers: [
                { ip: "1.2.3.4", port: 2302, community: "DayOne" },
              ],
            },
          };
        }
        return { data: [] };
      });
      jest.doMock("axios", () => ({ get: mockGet }));

      const settingsManager = require("../../src/main/settings");
      const servers = require("../../src/main/servers");

      // 1. Cold fetch: 1 hosted + 1 local + 1 fav placeholder, trust score disabled
      const { servers: first } = await servers.fetchDayZServers(1);
      expect(first).toHaveLength(3);
      expect(first.filter((s) => s.isFavoritePlaceholder)).toHaveLength(1);
      expect(first.find((s) => s.ip === "9.9.9.9").name).toBe("Fav One");
      expect(first.find((s) => s.ip === "1.2.3.4").verifiedCommunity).toBeUndefined();
      expect(first.find((s) => s.ip === "1.2.3.4").monetized).toBe(true);
      expect(first.find((s) => s.ip === "9.9.9.9").monetized).toBe(true);
      expect(first.find((s) => s.ip === "2.3.4.5").monetized).toBeUndefined();

      // Verify on-disk cache excludes favorite placeholders and verifiedCommunity
      const persistedCache = JSON.parse(_fs.readFileSync(cacheFile, "utf8"));
      const initialTimestamp = persistedCache.timestamp;
      expect(persistedCache.servers).toHaveLength(2);
      expect(persistedCache.servers.some((s) => s.isFavoritePlaceholder)).toBe(false);

      // 2. Warm cache: remove 9.9.9.9, add 8.8.8.8, and enable trust score
      await settingsManager.updateSettings((current) => {
        current.favorites = [{ ip: "8.8.8.8", port: 2402, name: "Fav Two" }];
        current.enableTrustScore = true;
      });
      mockGet.mockClear();

      const { servers: second } = await servers.fetchDayZServers(2);
      expect(second).toHaveLength(3);
      expect(second.find((s) => s.ip === "9.9.9.9")).toBeUndefined();
      expect(second.find((s) => s.ip === "8.8.8.8")).toMatchObject({
        isFavoritePlaceholder: true,
        name: "Fav Two",
        port: 2402,
        monetized: true,
      });
      expect(second.find((s) => s.ip === "1.2.3.4").verifiedCommunity).toBe("DayOne");
      // Hosted list was NOT refetched on warm cache hit
      expect(
        mockGet.mock.calls.some(([url]) => url.endsWith("hosted_servers.json")),
      ).toBe(false);
      expect(
        mockGet.mock.calls.some(([url]) => url.endsWith("monetized_ips.json")),
      ).toBe(false);
      // Source cache timestamp was NOT refreshed on warm cache hit
      const afterSecondCache = JSON.parse(_fs.readFileSync(cacheFile, "utf8"));
      expect(afterSecondCache.timestamp).toBe(initialTimestamp);

      // 3. Warm cache: disable trust score again and clear favorites
      await settingsManager.updateSettings((current) => {
        current.favorites = [];
        current.enableTrustScore = false;
      });
      mockGet.mockClear();

      const { servers: third } = await servers.fetchDayZServers(3);
      expect(third).toHaveLength(2);
      expect(third.some((s) => s.isFavoritePlaceholder)).toBe(false);
      expect(third.find((s) => s.ip === "1.2.3.4").verifiedCommunity).toBeUndefined();
      expect(mockGet).not.toHaveBeenCalled();
    });

    test("R09: strips legacy persisted favorite placeholders from v2 cache while preserving real customList servers", async () => {
      const directory = "/tmp/dzlinux-test-data";
      _fs.mkdirSync(directory, { recursive: true });
      _fs.writeFileSync(
        _path.join(directory, "settings.json"),
        JSON.stringify({
          favorites: [],
          modDirectory: "/workshop",
          enableTrustScore: false,
        }),
      );
      _fs.writeFileSync(
        _path.join(directory, "server_cache.json"),
        JSON.stringify({
          schemaVersion: 2,
          timestamp: Date.now(),
          servers: [
            {
              ip: "9.9.9.9",
              port: 2302,
              name: "Old Cached Favorite",
              isFavoritePlaceholder: true,
              customList: true,
            },
            {
              ip: "1.2.3.4",
              port: 2302,
              name: "Real Hosted Server",
              customList: true,
              verifiedCommunity: "StaleCommunity",
            },
          ],
        }),
      );

      const servers = require("../../src/main/servers");
      const { servers: result } = await servers.fetchDayZServers(1);
      expect(result).toHaveLength(1);
      expect(result[0].ip).toBe("1.2.3.4");
      expect(result[0].verifiedCommunity).toBeUndefined();
    });

    test("an older refresh cannot overwrite a newer vanilla result for the same canonical address", async () => {
      const pending = [];
      const queryServerGameDig = jest.fn(() => new Promise(resolve => pending.push(resolve)));
      jest.doMock("../../src/main/serverQuery", () => ({ queryServerGameDig }));
      try {
        const { refreshServerModCache } = require("../../src/main/servers");
        const older = refreshServerModCache("EXAMPLE.ORG", "02402", 27017);
        const newer = refreshServerModCache("example.org", 2402, 27017);
        expect(queryServerGameDig.mock.calls[0][3].aborted).toBe(true);
        pending[1]({ mods: [], modded: false });
        const latest = await newer;
        pending[0]({ mods: [{ id: "111", name: "Old" }], modded: true });
        await expect(older).resolves.toBeNull();
        const data = JSON.parse(await _fs.promises.readFile("/tmp/dzlinux-test-data/mods_metadata_cache.json", "utf8"));
        expect(data.entries["example.org:2402"]).toMatchObject({ mods: [], modded: false, timestamp: latest.timestamp });
      } finally { jest.dontMock("../../src/main/serverQuery"); }
    });

    test("projects modsVerifiedAt from cached mod metadata entries", async () => {
      const directory = "/tmp/dzlinux-test-data";
      const verifiedAt = Date.now() - 5000;
      await _fs.promises.mkdir(directory, { recursive: true });
      await _fs.promises.writeFile(
        _path.join(directory, "settings.json"),
        JSON.stringify({ favorites: [], modDirectory: "/workshop", enableTrustScore: false }),
      );
      await _fs.promises.writeFile(
        _path.join(directory, "server_cache.json"),
        JSON.stringify({
          schemaVersion: 2,
          timestamp: Date.now(),
          servers: [{ ip: "1.2.3.4", port: 2302, name: "Cached Server", customList: true }],
        }),
      );
      await _fs.promises.writeFile(
        _path.join(directory, "mods_metadata_cache.json"),
        JSON.stringify({
          timestamp: verifiedAt,
          entries: {
            "1.2.3.4:2302": { timestamp: verifiedAt, mods: [], modded: false },
          },
        }),
      );

      const servers = require("../../src/main/servers");
      const { servers: result } = await servers.fetchDayZServers(1);
      expect(result[0]).toMatchObject({
        ip: "1.2.3.4",
        mods: [],
        hasQueriedMods: true,
        modsVerifiedAt: verifiedAt,
      });
    });
  });
});
