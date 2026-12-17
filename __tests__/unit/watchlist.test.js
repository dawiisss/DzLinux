jest.mock("electron", () => {
  const notification = jest.fn(() => ({ show: jest.fn(), on: jest.fn(), close: jest.fn() }));
  notification.isSupported = jest.fn(() => true);
  return { app: { getPath: () => "/tmp/watchlist-fixture" }, Notification: notification, BrowserWindow: { getAllWindows: jest.fn(() => []) } };
}, { virtual: true });
jest.mock("node:fs/promises", () => ({ readFile: jest.fn(), writeFile: jest.fn().mockResolvedValue() }));
jest.mock("../../src/main/fileUtils", () => ({ writeJsonAtomically: jest.fn().mockResolvedValue() }));
jest.mock("../../src/main/settings", () => ({ loadSettingsAsync: jest.fn().mockResolvedValue({}), saveSettings: jest.fn().mockResolvedValue(true) }));

let repo;
let disk;
let settings;
let atomic;
let watchModel;
let notifications;
let DesktopNotification;
let windows;
const legacy = { ip: "1.2.3.4", port: 2302, active: true, name: "Server 1", threshold: 50, mode: "below" };
const config = { ip: legacy.ip, port: legacy.port, condition: { type: "free-slots", value: 1 } };
const rule = (extra = {}) => ({ ...config, enabled: true, condition: { type: "legacy-player-at-most", value: 50 }, alertPolicy: "repeat", cooldownSeconds: 300, episodeLatched: false, pendingEpisode: false, lastAlertAt: null, ...extra });
const observation = (players) => ({ status: "online", players, capacity: 60 });

beforeEach(() => {
  jest.resetModules(); jest.clearAllMocks();
  disk = require("node:fs/promises");
  disk.readFile.mockRejectedValue(Object.assign(new Error("missing"), { code: "ENOENT" }));
  disk.writeFile.mockResolvedValue();
  settings = require("../../src/main/settings"); settings.loadSettingsAsync.mockResolvedValue({});
  atomic = require("../../src/main/fileUtils").writeJsonAtomically; atomic.mockResolvedValue();
  repo = require("../../src/main/watchlist");
  watchModel = require("../../src/main/watchlistModel");
  notifications = require("../../src/main/watchlistNotifications").createNotifications;
  const electron = require("electron"); DesktopNotification = electron.Notification; windows = electron.BrowserWindow;
  DesktopNotification.isSupported.mockReturnValue(true);
});

describe("Watchlist repository and migrated policies", () => {
  test.each([true, false])("a delayed save cannot create a stale auto-join offer (suspend %s)", async suspend => {
    const { createMonitor } = require("../../src/main/watchlistMonitor");
    await repo.add({ ...config, autoJoin: true, alertPolicy: "once" });
    let now = 100000;
    const query = jest.fn(async () => ({ status: "online", reportedPlayers: 6, reportedCapacity: 60 }));
    const monitor = createMonitor({ repo, now: () => now, query });
    const offer = jest.fn();
    const alert = jest.fn();
    monitor.events.on("offer", offer);
    monitor.events.on("alert", alert);
    try {
      await monitor.configure({ watchlistRefreshEnabled: false });
      let release;
      const writing = new Promise(start => {
        atomic.mockImplementationOnce(() => new Promise(done => { release = done; start(); }));
      });
      const run = monitor.refresh();
      await writing;
      if (suspend) {
        monitor.sleep();
        now += 1000; // Within the offer TTL, but in a new monitoring session.
        monitor.wake();
      } else {
        now += 60000;
      }
      release();
      await run;
      expect(query).toHaveBeenCalledTimes(1);
      expect(alert).toHaveBeenCalledTimes(1);
      expect(offer).not.toHaveBeenCalled();
      expect(monitor.snapshot().autoJoin.offer).toBeNull();
    } finally { await monitor.stop(); }
  });

  test("delivers each committed one-shot alert once when an unrelated watch is removed during the write", async () => {
    const { createMonitor } = require("../../src/main/watchlistMonitor");
    const targets = [];
    for (const priority of [1, 2, 3]) {
      targets.push(await repo.add({ ...config, ip: `192.0.2.${priority}`, priority }));
    }
    const monitor = createMonitor({ repo, now: () => 100000,
      query: async () => ({ status: "online", reportedPlayers: 1, reportedCapacity: 60 }) });
    const delivered = [];
    monitor.events.on("alert", alert => delivered.push(alert.eventId));
    try {
      await monitor.configure({ watchlistRefreshEnabled: false });
      let writeStarted;
      let finishWrite;
      const started = new Promise(resolve => { writeStarted = resolve; });
      atomic.mockImplementationOnce(() => new Promise(resolve => { finishWrite = resolve; writeStarted(); }));
      const refresh = monitor.refresh();
      await started;
      const edit = monitor.command("remove", [targets[2].id]);
      finishWrite();
      await Promise.all([refresh, edit]);
      await monitor.refresh();
      const { entries } = await repo.loadDocument();
      expect(entries).toHaveLength(2);
      expect(entries.every(entry => !entry.enabled && entry.pausedReason === "alerted")).toBe(true);
      expect(delivered.sort()).toEqual(entries.map(entry => entry.lastEventId).sort());
    } finally {
      await monitor.stop();
    }
  });

  test("rejected edits preserve the claimed auto-join offer and a committed edit clears it", async () => {
    const { createMonitor } = require("../../src/main/watchlistMonitor");
    const entry = await repo.add({ ...config, autoJoin: true });
    const monitor = createMonitor({
      repo,
      now: () => 100000,
      query: async () => ({ status: "online", reportedPlayers: 1, reportedCapacity: 60 }),
    });
    try {
      await monitor.configure({ watchlistRefreshEnabled: false });
      await monitor.refresh();
      const offer = monitor.claimAutoJoin(monitor.snapshot().autoJoin.offer.eventId, 1);
      await expect(monitor.command("update", [entry.id, { name: "Stale" }, 0])).rejects.toThrow("This watch changed");
      atomic.mockRejectedValueOnce(new Error("Write failed"));
      await expect(monitor.command("update", [entry.id, { name: "Unsaved" }, 1])).rejects.toThrow("Write failed");
      expect(monitor.snapshot().autoJoin.offer.offerId).toBe(offer.offerId);
      await monitor.command("update", [entry.id, { name: "Saved" }, 1]);
      expect(monitor.snapshot().autoJoin.offer).toBeNull();
    } finally {
      await monitor.stop();
    }
  });
  test("returns an empty versioned watchlist when no file or settings entries exist", async () => {
    expect(await repo.loadDocument()).toEqual({ schemaVersion: 2, revision: 1, entries: [] });
  });
  test("returns watchlist from standalone file and preserves its threshold", async () => {
    disk.readFile.mockResolvedValue(JSON.stringify([legacy]));
    const document = await repo.loadDocument();
    expect(document.entries[0]).toMatchObject({ enabled: true, condition: { type: "legacy-player-at-most", value: 50 } });
    expect(disk.writeFile).toHaveBeenCalledWith(expect.stringContaining(".v1-backup"), JSON.stringify([legacy]), expect.objectContaining({ flag: "wx" }));
  });
  test("migrates watchlist from settings if no standalone file exists", async () => {
    settings.loadSettingsAsync.mockResolvedValue({ watchlist: [legacy], theme: "dark" });
    expect((await repo.loadDocument()).entries).toHaveLength(1);
    expect(settings.saveSettings).toHaveBeenCalledWith({ watchlist: [] });
  });
  test("writes a targeted watch mutation to the standalone file", async () => {
    const entry = await repo.add(config);
    expect(atomic).toHaveBeenCalledWith(expect.stringContaining("watchlist.json"), expect.objectContaining({ schemaVersion: 2, entries: [entry] }));
    expect(entry).toMatchObject({ alertPolicy: "once", enabled: true });
  });
  test("triggers an alert when threshold is met (below mode)", () => {
    expect(watchModel.evaluate(rule(), observation(40), {}, 1000000).alert).toBe(true);
  });
  test("triggers an alert when threshold is met (above mode)", () => {
    expect(watchModel.evaluate(rule({ condition: { type: "population-at-least", value: 50 } }), observation(60), {}, 1000000).alert).toBe(true);
  });
  test("suppresses repeat alerts during cooldown and re-notifies after cooldown while condition stays met", () => {
    const entry = rule({ episodeLatched: true, cooldownSeconds: 300, lastAlertAt: 900000 });
    expect(watchModel.evaluate(entry, observation(40), {}, 1000000).alert).toBe(false);
    expect(watchModel.evaluate(entry, observation(40), {}, 1200000).alert).toBe(true);
  });
  test("does not trigger an alert for once policy if the episode is already latched", () => {
    expect(watchModel.evaluate(rule({ alertPolicy: "once", episodeLatched: true }), observation(40), {}, 1000000).alert).toBe(false);
  });
  test("server-back-online repeat watches still require a new outage before re-alerting", () => {
    const entry = rule({ condition: { type: "server-back-online" }, alertPolicy: "repeat", cooldownSeconds: 60, episodeLatched: true, lastAlertAt: 100000 });
    expect(watchModel.evaluate(entry, observation(40), {}, 500000).alert).toBe(false);
    const fail1 = watchModel.evaluate(entry, { status: "unreachable" }, {}, 510000, 10000, 1);
    const fail2 = watchModel.evaluate(entry, { status: "unreachable" }, fail1.runtime, 520000, 10000, 1);
    const recovered = watchModel.evaluate(entry, observation(40), fail2.runtime, 530000, 10000, 1);
    expect(recovered.alert).toBe(true);
  });
  test("notifies on app launch for previously alerted repeat watches and respects cooldown afterward", async () => {
    const { createMonitor } = require("../../src/main/watchlistMonitor");
    let currentTime = 100000;
    const saved = {
      schemaVersion: 2,
      revision: 3,
      entries: [{
        id: "11111111-1111-4111-8111-111111111111",
        ip: "1.2.3.4",
        port: 2302,
        queryPort: 2303,
        name: "Server 1",
        condition: { type: "free-slots", value: 1 },
        alertPolicy: "repeat",
        cooldownSeconds: 60,
        autoJoin: false,
        priority: 1,
        enabled: true,
        configRevision: 1,
        pausedReason: null,
        snoozedUntil: null,
        lastAlertAt: 95000,
        lastEventId: "22222222-2222-4222-8222-222222222222",
        episodeLatched: true,
        pendingEpisode: false,
      }],
    };
    disk.readFile.mockResolvedValue(JSON.stringify(saved));
    const monitor = createMonitor({
      repo,
      now: () => currentTime,
      query: async () => ({ status: "online", reportedPlayers: 40, reportedCapacity: 60 }),
    });
    const alerts = [];
    monitor.events.on("alert", (alert) => alerts.push(alert));
    try {
      await monitor.configure({ watchlistRefreshEnabled: false });
      await monitor.refresh();
      expect(alerts).toHaveLength(1);
      currentTime += 30000;
      await monitor.refresh();
      expect(alerts).toHaveLength(1);
      currentTime += 30000;
      await monitor.refresh();
      expect(alerts).toHaveLength(2);
    } finally {
      await monitor.stop();
    }
  });
  test("resuming a paused watch clears its latch and cooldown so it can notify immediately", async () => {
    const { createMonitor } = require("../../src/main/watchlistMonitor");
    const entry = await repo.add({ ...config, alertPolicy: "repeat", cooldownSeconds: 300 });
    const monitor = createMonitor({
      repo,
      now: () => 200000,
      query: async () => ({ status: "online", reportedPlayers: 40, reportedCapacity: 60 }),
    });
    const alerts = [];
    monitor.events.on("alert", (alert) => alerts.push(alert));
    try {
      await monitor.configure({ watchlistRefreshEnabled: false });
      await monitor.refresh();
      expect(alerts).toHaveLength(1);
      await monitor.command("setEnabled", [entry.id, false]);
      await monitor.command("setEnabled", [entry.id, true]);
      await monitor.refresh();
      expect(alerts).toHaveLength(2);
    } finally {
      await monitor.stop();
    }
  });
  test("rearms an episode when the threshold is no longer met", () => {
    expect(watchModel.evaluate(rule({ episodeLatched: true }), observation(60), {}, 1000000).patch.episodeLatched).toBe(false);
  });
  test("uses the saved global threshold if a legacy local threshold is missing", async () => {
    const entry = { ...legacy }; delete entry.threshold;
    disk.readFile.mockResolvedValue(JSON.stringify([entry])); settings.loadSettingsAsync.mockResolvedValue({ watchlistThreshold: 45 });
    expect((await repo.loadDocument()).entries[0].condition.value).toBe(45);
  });
  test("skips inactive watches without silently rearming an alerted episode", () => {
    const result = watchModel.evaluate(rule({ enabled: false, episodeLatched: true }), observation(40), {}, 1000000);
    expect(result.alert).toBe(false); expect(result.patch).toEqual({});
  });
  test("does nothing if native notifications are not supported", () => {
    DesktopNotification.isSupported.mockReturnValue(false);
    notifications(jest.fn()).deliver({ server: legacy, condition: "At most 50 players" });
    expect(DesktopNotification).not.toHaveBeenCalled();
  });
  test("handles boundary cases exactly at threshold", () => {
    expect(watchModel.evaluate(rule(), observation(50), {}, 1000000).alert).toBe(true);
    expect(watchModel.evaluate(rule({ condition: { type: "population-at-least", value: 50 } }), observation(50), {}, 1000000).alert).toBe(true);
  });
  test("handles native notification show failure gracefully", () => {
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    DesktopNotification.mockImplementationOnce(() => ({ on: jest.fn(), show: () => { throw new Error("show failure"); } }));
    expect(() => notifications(jest.fn()).deliver({ server: legacy, condition: "Ready" })).not.toThrow();
    expect(log).toHaveBeenCalled(); log.mockRestore();
  });
  test("notification click restores and focuses an available window", () => {
    const sender = { send: jest.fn() };
    const windowFixture = { isDestroyed: () => false, isMinimized: () => true, restore: jest.fn(), show: jest.fn(), focus: jest.fn(), webContents: sender };
    windows.getAllWindows.mockReturnValue([windowFixture]);
    const click = jest.fn(); const alert = { server: legacy, condition: "Ready" };
    notifications(click).deliver(alert);
    DesktopNotification.mock.results[0].value.on.mock.calls.find(([name]) => name === "click")[1]();
    expect(windowFixture.restore).toHaveBeenCalled(); expect(windowFixture.focus).toHaveBeenCalled(); expect(click).toHaveBeenCalledWith(alert, sender);
  });
  test("preserves auto-join configuration and server context during migration", async () => {
    disk.readFile.mockResolvedValue(JSON.stringify([{ ...legacy, autoJoin: true, queryPort: 2305 }]));
    expect((await repo.loadDocument()).entries[0]).toMatchObject({ autoJoin: true, ip: legacy.ip, port: legacy.port, queryPort: 2305, name: legacy.name });
  });
  test("preserves a committed one-shot auto-join offer when an unrelated watch is removed during the wave", async () => {
    const { createMonitor } = require("../../src/main/watchlistMonitor");
    const watchA = await repo.add({ ...config, ip: "1.2.3.4", port: 2302, alertPolicy: "once", autoJoin: true, priority: 1 });
    const watchB = await repo.add({ ...config, ip: "5.6.7.8", port: 2302, alertPolicy: "once", autoJoin: false, priority: 2 });
    const ref = { monitor: null };
    let removeTriggered = false;
    let removeDuringWave = false;
    const wrappedRepo = {
      ...repo,
      async update(id, mutator) {
        const result = await repo.update(id, mutator);
        if (id === watchA.id) removeDuringWave = true;
        return result;
      },
      async loadDocument() {
        if (removeDuringWave && !removeTriggered) {
          removeTriggered = true;
          await ref.monitor.command("remove", [watchB.id]);
        }
        return repo.loadDocument();
      },
    };
    const monitor = createMonitor({
      repo: wrappedRepo,
      now: () => 200000,
      query: async (ip) => ip === "1.2.3.4"
        ? { status: "online", reportedPlayers: 40, reportedCapacity: 60 }
        : { status: "online", reportedPlayers: 60, reportedCapacity: 60 },
    });
    ref.monitor = monitor;
    const alerts = [];
    const offers = [];
    monitor.events.on("alert", (alert) => alerts.push(alert));
    monitor.events.on("offer", (offer) => offers.push(offer));
    try {
      await monitor.configure({ watchlistRefreshEnabled: false });
      await monitor.refresh();
      expect(removeTriggered).toBe(true);
      expect(alerts).toHaveLength(1);
      expect(offers).toHaveLength(1);
      expect(offers[0]).toMatchObject({ watchId: watchA.id, eventId: alerts[0].eventId });
      expect(monitor.snapshot().autoJoin.offer).toMatchObject({ watchId: watchA.id });
    } finally {
      await monitor.stop();
    }
  });
  test("does not emit an auto-join offer when the alerting watch itself is disabled during the wave", async () => {
    const { createMonitor } = require("../../src/main/watchlistMonitor");
    const watchA = await repo.add({ ...config, ip: "1.2.3.4", port: 2302, alertPolicy: "once", autoJoin: true, priority: 1 });
    const watchB = await repo.add({ ...config, ip: "5.6.7.8", port: 2302, alertPolicy: "once", autoJoin: false, priority: 2 });
    const ref = { monitor: null };
    let disableTriggered = false;
    const wrappedRepo = {
      ...repo,
      async update(id, mutator) {
        if (id === watchB.id && !disableTriggered) {
          disableTriggered = true;
          await ref.monitor.command("setEnabled", [watchA.id, false]);
        }
        return repo.update(id, mutator);
      },
    };
    const monitor = createMonitor({
      repo: wrappedRepo,
      now: () => 200000,
      query: async () => ({ status: "online", reportedPlayers: 40, reportedCapacity: 60 }),
    });
    ref.monitor = monitor;
    const alerts = [];
    const offers = [];
    monitor.events.on("alert", (alert) => alerts.push(alert));
    monitor.events.on("offer", (offer) => offers.push(offer));
    try {
      await monitor.configure({ watchlistRefreshEnabled: false });
      await monitor.refresh();
      expect(disableTriggered).toBe(true);
      expect(alerts).toHaveLength(1);
      expect(offers).toHaveLength(0);
      expect(monitor.snapshot().autoJoin.offer).toBeNull();
    } finally {
      await monitor.stop();
    }
  });
});
