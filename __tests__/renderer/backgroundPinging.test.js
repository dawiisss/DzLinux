/** @jest-environment jsdom */

jest.mock("../../src/renderer/serverRow.js", () => ({ buildServerRow: jest.fn(), renderMetadataBadges: jest.fn() }));
jest.mock("../../src/renderer/modManager.js", () => ({ refreshLocalModsCache: jest.fn() }));

const { state } = require("../../src/renderer/state.js");
const { applyPingResult } = require("../../src/renderer/utils.js");
const { startBackgroundPinging, refreshServers } = require("../../src/renderer/serverBrowser/serverBrowserRender.js");

test("a slow favorite holds only its own slot and cancellation leaves queued servers untouched", async () => {
  jest.useFakeTimers();
  const favorite = { ip: "PLAY.example", port: 2302 };
  const live = { ip: "192.0.2.10", port: 2302, realPing: 18, _needsRefreshPing: true };
  const next = { ip: "192.0.2.11", port: 2302 };
  const last = { ip: "192.0.2.12", port: 2302 };
  const pending = [];
  const ping = jest.fn(() => new Promise(resolve => pending.push(resolve)));
  window.api = { servers: { ping } };
  state.settings = { queryConcurrency: 2 };
  state.favoritesSet.add("play.example:2302");
  state.allServers = [next, last, live, favorite, { ...favorite, ip: "play.example" }];
  try {
    const sweep = startBackgroundPinging();
    await jest.advanceTimersByTimeAsync(0);
    expect(ping.mock.calls.map(([ip]) => ip)).toEqual([favorite.ip, live.ip]);
    pending[1]({ ping: 22, players: 2 });
    await jest.advanceTimersByTimeAsync(0);
    expect(live.realPing).toBe(22);
    expect(ping.mock.calls.map(([ip]) => ip)).toEqual([favorite.ip, live.ip, next.ip]);
    state.bgPing.generation++;
    pending[0]({ ping: 10 });
    pending[2]({ ping: 20 });
    await sweep;
    await jest.advanceTimersByTimeAsync(400);
    expect(ping).toHaveBeenCalledTimes(3);
    expect(favorite.realPing).toBeUndefined();
    expect(next.realPing).toBeUndefined();
    expect(last.isPinging).toBeUndefined();
  } finally {
    state.bgPing.isRunning = false;
    state.allServers = [];
    state.favoritesSet.clear();
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});

test("shows one canonical server before the Workshop scan finishes and refreshes its badges once", async () => {
  const { refreshLocalModsCache } = require("../../src/renderer/modManager.js");
  const render = jest.fn();
  document.addEventListener("dzlinux:render-servers", render);
  try {
    document.body.innerHTML = "";
    state.sort = { column: "name", direction: "asc" };
    state.settings = { autoRefreshEnabled: false };
    state.allServers = [];
    state.localModsSet = new Set();
    let finish;
    refreshLocalModsCache.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const placeholder = { id: "fav", ip: "DAYZ.example", port: "02302", isFavoritePlaceholder: true };
    const listed = { id: "listed", ip: "dayz.example", port: 2302, name: "Listed", realPing: 14 };
    window.api = { servers: { fetch: jest.fn().mockResolvedValue({ hostedAvailable: true, servers: [placeholder, listed, placeholder] }) } };
    await refreshServers();
    expect(state.hostedListAvailable).toBe(true);
    expect(state.allServers).toEqual([expect.objectContaining({ id: "listed", originalIndex: 0, isFavoritePlaceholder: false })]);
    expect(state.serversByKey.get("dayz.example:2302")).toBe(state.allServers[0]);
    expect(render).toHaveBeenCalledTimes(1);
    state.localModsSet = new Set(["42"]);
    finish({ status: "complete" });
    await Promise.resolve();
    await Promise.resolve();
    expect(render).toHaveBeenCalledTimes(2);
  } finally {
    document.removeEventListener("dzlinux:render-servers", render);
  }
});

test("an outage keeps visible servers and refresh time while continuing live pings", async () => {
  jest.useFakeTimers();
  try {
    document.body.innerHTML = `
      <span id="footerStatusText">Connected</span>
      <span id="footerLastRefresh">Last refresh: 09:00:00</span>
      <div id="connectionBanner"></div>
    `;
    state.settings = { autoRefreshEnabled: false };
    const hosted = { id: "hosted", name: "Test server", ip: "192.0.2.10", port: 2302, realPing: 20 };
    state.allServers = [hosted];
    window.api = { servers: {
      fetch: jest.fn().mockResolvedValue({
        hostedAvailable: false,
        servers: [{ id: "local", ip: "192.0.2.20", port: 2302 }],
      }),
      ping: jest.fn().mockResolvedValue({ ping: 22, players: 12 }),
      cancelPingGeneration: jest.fn(),
    } };

    await refreshServers(true);
    await jest.advanceTimersByTimeAsync(0);

    expect(state.allServers).toEqual([hosted]);
    expect(window.api.servers.ping).toHaveBeenCalledWith(hosted.ip, hosted.port, undefined, expect.any(String));
    expect(hosted).toMatchObject({ realPing: 22, players: 12 });
    expect(document.getElementById("footerStatusText").textContent).toBe("Offline");
    expect(document.getElementById("footerLastRefresh").textContent).toBe("Last refresh: 09:00:00");
  } finally {
    state.hostedListAvailable = true;
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});

test("a rejected server fetch marks hostedListAvailable false and re-renders cached servers", async () => {
  jest.useFakeTimers();
  const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  const renderSpy = jest.fn();
  document.addEventListener("dzlinux:render-servers", renderSpy);
  try {
    document.body.innerHTML = `
      <span id="footerStatusText">Connected</span>
      <div id="connectionBanner"></div>
    `;
    state.settings = { autoRefreshEnabled: false };
    state.hostedListAvailable = true;
    state.allServers = [{ id: "cached", name: "Cached", ip: "192.0.2.30", port: 2302 }];
    window.api = {
      servers: {
        fetch: jest.fn().mockRejectedValue(new Error("IPC failed")),
        cancelPingGeneration: jest.fn(),
      },
    };

    await refreshServers(true);

    expect(state.hostedListAvailable).toBe(false);
    expect(document.getElementById("footerStatusText").textContent).toBe("Offline");
    expect(renderSpy).toHaveBeenCalledTimes(1);
  } finally {
    document.removeEventListener("dzlinux:render-servers", renderSpy);
    errorSpy.mockRestore();
    state.hostedListAvailable = true;
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});

test("lightweight ping results preserve known Workshop mods and their category", () => {
  const server = { mods: [{ id: "123", name: "Cached mod" }], modded: true };
  applyPingResult(server, { ping: 20, players: 37, mods: null, modded: false });
  expect(server.players).toBe(37);
  expect(server.mods).toEqual([{ id: "123", name: "Cached mod" }]);
  expect(server.modded).toBe(true);
});

test("live updates retain measurement provenance and clear it when the next response is unknown", () => {
  const server = { players: 0, maxPlayers: 60 };
  applyPingResult(server, { ping: 20, players: 0, maxPlayers: 60, reportedPlayers: 0, reportedCapacity: 60 });
  expect(server).toMatchObject({ reportedPlayers: 0, reportedCapacity: 60 });
  applyPingResult(server, { ping: 20, players: 0, maxPlayers: 60, reportedPlayers: null, reportedCapacity: null });
  expect(server).toMatchObject({ reportedPlayers: null, reportedCapacity: null });
  applyPingResult(server, { ping: 20, players: 17, maxPlayers: 80, reportedPlayers: 17, reportedCapacity: 80 });
  applyPingResult(server, null);
  expect(server).toMatchObject({ reportedPlayers: null, reportedCapacity: null, failedPing: true });
});

test("a completed old pool does not unlock the newer generation", async () => {
  state.settings = { queryConcurrency: 1 };
  state.allServers = [{ ip: "1.2.3.4", port: 2302 }];
  state.bgPing.isRunning = false;
  state.bgPing.generation = 1;
  let finish;
  window.api = { servers: { ping: jest.fn(() => new Promise(resolve => { finish = resolve; })) } };
  const oldPool = startBackgroundPinging();
  await Promise.resolve();
  state.bgPing.generation = 2;
  state.bgPing.isRunning = true;
  finish({ ping: 10, players: 5 });
  await oldPool;
  expect(state.bgPing.isRunning).toBe(true);
  expect(state.allServers[0].realPing).toBeUndefined();
});

test("R10: single-response server refresh preserves measurements already received from a live ping", async () => {
  jest.useFakeTimers();
  try {
    document.body.innerHTML = '<table><tbody id="serverListBody"></tbody></table>';
    state.settings = { autoRefreshEnabled: false };
    state.sort = { column: "name", direction: "asc" };
    const existing = {
      id: "custom-1-2-3-4-2302",
      ip: "1.2.3.4",
      port: 2302,
      name: "Server",
      players: 0,
      maxPlayers: 60,
      reportedPlayers: null,
      reportedCapacity: null,
    };
    state.allServers = [existing];
    const unqueried = {
      id: "custom-1-2-3-4-2302",
      ip: "1.2.3.4",
      port: 2302,
      name: "Server",
      players: 0,
      maxPlayers: 60,
      reportedPlayers: null,
      reportedCapacity: null,
    };
    window.api = {
      servers: {
        fetch: jest.fn(async () => {
          applyPingResult(state.allServers[0], {
            status: "online",
            ping: 20,
            players: 17,
            maxPlayers: 80,
            reportedPlayers: 17,
            reportedCapacity: 80,
          });
          return { servers: [unqueried], hostedAvailable: true };
        }),
        ping: jest.fn(),
      },
    };
    await refreshServers();
    expect(state.allServers).toHaveLength(1);
    expect(state.allServers[0]).toBe(existing);
    expect(state.allServers[0]).toMatchObject({
      players: 17,
      maxPlayers: 80,
      reportedPlayers: 17,
      reportedCapacity: 80,
      realPing: 20,
    });
    expect(window.api.servers.ping).not.toHaveBeenCalled();
  } finally {
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});

test("R11: overlapping manual and auto-refresh with unchanged inputs coalesce into a single fetch and restart one timer", async () => {
  jest.useFakeTimers();
  try {
    document.body.innerHTML = `
      <button id="refreshServersBtn"></button>
      <span id="countdownBadge"></span>
      <table><tbody id="serverListBody"></tbody></table>
    `;
    state.settings = {
      autoRefreshEnabled: true,
      autoRefreshTime: 60,
      modDirectory: "/workshop",
      enableTrustScore: true,
    };
    state.favorites = [];
    state.allServers = [];

    let resolveFetch;
    window.api = {
      servers: {
        fetch: jest.fn(
          () =>
            new Promise((resolve) => {
              resolveFetch = resolve;
            }),
        ),
        ping: jest.fn().mockResolvedValue({ ping: 15, players: 4, maxPlayers: 60 }),
        cancelPingGeneration: jest.fn(),
      },
    };

    const autoPromise = refreshServers(true);
    const manualPromise = refreshServers(false);
    expect(manualPromise).toBe(autoPromise);
    expect(document.getElementById("refreshServersBtn").disabled).toBe(true);
    await Promise.resolve();
    expect(window.api.servers.fetch).toHaveBeenCalledTimes(1);

    resolveFetch({ servers: [{ id: "custom-1-1-1-1-2302", ip: "1.1.1.1", port: 2302, name: "One" }], hostedAvailable: true });
    await Promise.all([autoPromise, manualPromise]);

    expect(window.api.servers.fetch).toHaveBeenCalledTimes(1);
    expect(document.getElementById("refreshServersBtn").disabled).toBe(false);
    expect(state.autoRefresh.interval).not.toBeNull();
    expect(state.autoRefresh.countdownInterval).not.toBeNull();
  } finally {
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});

test("R12: stale refresh generation completion or failure cannot overwrite newer state, mark footer offline, or restart timers", async () => {
  jest.useFakeTimers();
  try {
    document.body.innerHTML = `
      <span id="footerStatusDot"></span>
      <span id="footerStatusText"></span>
      <div id="connectionBanner"></div>
      <span id="countdownBadge"></span>
      <table><tbody id="serverListBody"></tbody></table>
    `;
    state.settings = {
      autoRefreshEnabled: false,
      modDirectory: "/workshop-a",
      enableTrustScore: true,
    };
    state.favorites = [];
    state.allServers = [];

    const pendingFetches = [];
    window.api = {
      servers: {
        fetch: jest.fn(
          () =>
            new Promise((resolve, reject) => {
              pendingFetches.push({ resolve, reject });
            }),
        ),
        ping: jest.fn().mockResolvedValue({ ping: 10, players: 2, maxPlayers: 60 }),
        cancelPingGeneration: jest.fn(),
      },
    };

    // Start first refresh with /workshop-a
    const firstRun = refreshServers(false);
    await Promise.resolve();

    // Supersede by changing modDirectory and triggering second refresh
    state.settings.modDirectory = "/workshop-b";
    const secondRun = refreshServers(false);
    await Promise.resolve();

    expect(pendingFetches).toHaveLength(2);
    expect(window.api.servers.cancelPingGeneration).toHaveBeenCalled();

    // Resolve second (newer) refresh first
    pendingFetches[1].resolve({
      servers: [{ id: "custom-2-2-2-2-2302", ip: "2.2.2.2", port: 2302, name: "Newer Server" }],
      hostedAvailable: true,
    });
    await secondRun;
    expect(state.allServers).toHaveLength(1);
    expect(state.allServers[0].ip).toBe("2.2.2.2");
    expect(document.getElementById("footerStatusText").textContent).toBe("Connected");

    // Reject first (older) refresh after newer already succeeded
    pendingFetches[0].reject(new Error("Stale network error"));
    await firstRun;

    // Older failure must not mark footer Offline or clobber state.allServers
    expect(state.allServers).toHaveLength(1);
    expect(state.allServers[0].ip).toBe("2.2.2.2");
    expect(document.getElementById("footerStatusText").textContent).toBe("Connected");
  } finally {
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});

test("R10: 15,000 synthetic rows ingest in a single pass with unique entries", async () => {
  document.body.innerHTML = '<table><tbody id="serverListBody"></tbody></table>';
  state.settings = { autoRefreshEnabled: false, queryConcurrency: 1 };
  state.favorites = [];
  state.allServers = [];

  const synthetic = Array.from({ length: 15000 }, (_, i) => {
    const b2 = Math.floor(i / 256);
    const b3 = i % 256;
    const ip = `10.1.${b2}.${b3}`;
    return {
      id: `custom-10-1-${b2}-${b3}-2302`,
      ip,
      port: 2302,
      name: `Server ${i}`,
      players: i % 60,
      maxPlayers: 60,
      realPing: 25,
    };
  });

  let renderEvents = 0;
  const onRender = () => {
    renderEvents++;
  };
  document.addEventListener("dzlinux:render-servers", onRender);
  try {
    window.api = {
      servers: {
        fetch: jest.fn().mockResolvedValue({ servers: synthetic, hostedAvailable: true }),
        ping: jest.fn(),
      },
    };
    await refreshServers(false);
    expect(state.allServers).toHaveLength(15000);
    expect(renderEvents).toBe(1);
  } finally {
    document.removeEventListener("dzlinux:render-servers", onRender);
  }
});

test("clicking Refresh preserves live A2S server names/metadata instead of reverting to 'Unknown Server' and re-pings servers", async () => {
  document.body.innerHTML = '<span id="refreshProgressIndicator" hidden></span><table><tbody id="serverListBody"></tbody></table>';
  state.settings = { autoRefreshEnabled: false, queryConcurrency: 5 };
  state.favorites = [];
  state.allServers = [];

  const phonebookEntry = {
    id: "custom-145-239-149-79-2302",
    ip: "145.239.149.79",
    port: 2302,
    queryPort: 27016,
    name: "Unknown Server",
    country: "DE",
    players: 0,
    maxPlayers: 60,
    reportedPlayers: null,
    reportedCapacity: null,
    thirdPerson: true,
    modded: true,
    map: "",
    time: "",
    password: false,
  };

  let pingCount = 0;
  window.api = {
    servers: {
      fetch: jest.fn(async () => ({ servers: [{ ...phonebookEntry }], hostedAvailable: true })),
      ping: jest.fn(async () => {
        pingCount++;
        return {
          status: "online",
          name: pingCount === 1 ? "DayZ EU Official #1" : "DayZ EU Official #1 (Updated)",
          ping: pingCount === 1 ? 47 : 39,
          players: pingCount === 1 ? 58 : 64,
          maxPlayers: 100,
          reportedPlayers: pingCount === 1 ? 58 : 64,
          reportedCapacity: 100,
          map: "chernarusplus",
          time: "14:20",
          thirdPerson: false,
          modded: false,
          password: true,
        };
      }),
      cancelPingGeneration: jest.fn(),
    },
  };

  // First load + initial ping sweep
  await refreshServers(false);
  await new Promise((r) => setTimeout(r, 20));
  expect(pingCount).toBe(1);
  expect(state.allServers[0]).toMatchObject({
    name: "DayZ EU Official #1",
    players: 58,
    maxPlayers: 100,
    realPing: 47,
    map: "chernarusplus",
    time: "14:20",
    thirdPerson: false,
    modded: false,
    password: true,
  });

  // Second refresh: pause ping resolution to inspect state immediately after fetch reconciliation
  let resolveSecondPing;
  window.api.servers.ping.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveSecondPing = resolve;
      }),
  );

  await refreshServers(false);
  // While second ping is still in progress, indicator must be visible with tooltip
  const indicator = document.getElementById("refreshProgressIndicator");
  expect(indicator.hidden).toBe(false);
  expect(indicator.title).toBe("Refreshing server list...");
  // Immediately after fetch reconciliation (before second ping resolves), name and metadata must NOT revert to "Unknown Server"
  expect(state.allServers[0].name).toBe("DayZ EU Official #1");
  expect(state.allServers[0].map).toBe("chernarusplus");
  expect(state.allServers[0].time).toBe("14:20");
  expect(state.allServers[0].thirdPerson).toBe(false);
  expect(state.allServers[0].modded).toBe(false);
  expect(state.allServers[0].password).toBe(true);
  expect(window.api.servers.ping).toHaveBeenCalledTimes(2);

  // Now resolve the second ping and verify live measurements update
  resolveSecondPing({
    status: "online",
    name: "DayZ EU Official #1",
    ping: 39,
    players: 64,
    maxPlayers: 100,
    reportedPlayers: 64,
    reportedCapacity: 100,
    map: "chernarusplus",
    time: "15:00",
    thirdPerson: false,
    modded: false,
    password: true,
  });
  await new Promise((r) => setTimeout(r, 20));
  expect(indicator.hidden).toBe(true);
  expect(state.allServers[0]).toMatchObject({
    name: "DayZ EU Official #1",
    players: 64,
    maxPlayers: 100,
    realPing: 39,
    time: "15:00",
  });
});

test("an expired vanilla result yields to current directory mods on a live server", async () => {
  document.body.innerHTML = "";
  state.settings = { autoRefreshEnabled: false };
  state.sort = { column: "name", direction: "asc" };
  const address = { id: "expired", name: "Test", ip: "192.0.2.41", port: 2402, realPing: 11 };
  const model = {
    ...address, mods: [], modded: false, hasQueriedMods: true, modQueryFailed: false,
    modsVerifiedAt: Date.now() - 25 * 3600000,
  };
  state.allServers = [model];
  state.serversByKey = new Map([["192.0.2.41:2402", model]]);
  const mods = [{ id: "222", name: "Current" }];
  window.api = { servers: { fetch: async () => ({
    hostedAvailable: true, servers: [{ ...address, mods, modded: true }],
  }) } };
  await refreshServers();
  expect(state.allServers[0]).toBe(model);
  expect(model).toMatchObject({ mods, modded: true, hasQueriedMods: false });
  expect(model.modsVerifiedAt).toBeUndefined();
});

test("an older verified directory response cannot overwrite a newer explicit mod refresh", async () => {
  const older = Date.now() - 2000;
  const newer = older + 1000;
  const { refreshLocalModsCache } = require("../../src/renderer/modManager.js");
  const { rememberServerMods } = require("../../src/renderer/serverMods.js");
  refreshLocalModsCache.mockResolvedValue({ status: "complete", mods: [] });
  document.body.innerHTML = "";
  state.settings = { autoRefreshEnabled: false };
  state.sort = { column: "name", direction: "asc" };
  state.localModsSet = new Set();
  const existing = {
    id: "custom-1-2-3-4-2302",
    ip: "1.2.3.4",
    port: 2302,
    name: "Modded Server",
    mods: [],
    modded: false,
    hasQueriedMods: true,
    modQueryFailed: false,
    modsVerifiedAt: older,
  };
  state.allServers = [existing];
  state.serversByKey = new Map([["1.2.3.4:2302", existing]]);

  let resolveFetch;
  window.api = {
    servers: {
      fetch: jest.fn(() => new Promise((resolve) => { resolveFetch = resolve; })),
    },
  };

  const pendingRefresh = refreshServers(false);
  await Promise.resolve();
  // Simulate an explicit Refresh completing while the older directory fetch is still in flight.
  const freshMod = { id: "1559212036", name: "CF" };
  existing.mods = [freshMod];
  existing.modded = true;
  existing.hasQueriedMods = true;
  existing.modQueryFailed = false;
  existing.modsVerifiedAt = newer;
  rememberServerMods(existing, [freshMod], newer);

  resolveFetch({
    hostedAvailable: true,
    servers: [{
      id: "custom-1-2-3-4-2302",
      ip: "1.2.3.4",
      port: 2302,
      name: "Modded Server",
      mods: [],
      modded: false,
      hasQueriedMods: true,
      modQueryFailed: false,
      modsVerifiedAt: older,
    }],
  });
  await pendingRefresh;

  expect(state.allServers[0]).toMatchObject({
    mods: [freshMod],
    modded: true,
    hasQueriedMods: true,
    modQueryFailed: false,
    modsVerifiedAt: newer,
  });
});
