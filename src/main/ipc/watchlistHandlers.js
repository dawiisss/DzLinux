const { ipcMain, BrowserWindow } = require("electron");
const { monitor } = require("../watchlistMonitor");
const { createNotifications } = require("../watchlistNotifications");
const settingsManager = require("../settings");
const notifications = createNotifications((event, sender) => monitor.notificationClick(event, sender));
const attachedSenders = new Set();
const readyOwners = new Set();
const pendingAlerts = [];
const overflowQueuedAt = [];
const PENDING_ALERT_TTL_MS = 60000;
const MAX_PENDING_ALERTS = 20;

function pruneExpiredPending(now) {
  while (pendingAlerts.length && now - pendingAlerts[0].queuedAt > PENDING_ALERT_TTL_MS) {
    pendingAlerts.shift();
  }
  while (overflowQueuedAt.length && now - overflowQueuedAt[0] > PENDING_ALERT_TTL_MS) {
    overflowQueuedAt.shift();
  }
}

function broadcast(channel, payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload);
  }
}
function owner(sender) {
  if (!attachedSenders.has(sender.id)) {
    attachedSenders.add(sender.id);
    const release = () => { readyOwners.delete(sender.id); monitor.releaseOwner(sender.id); };
    sender.on("did-start-loading", release);
    sender.on("render-process-gone", release);
    sender.once("destroyed", () => { attachedSenders.delete(sender.id); release(); });
  }
  return sender.id;
}
function flushPendingAlerts(sender) {
  if (!pendingAlerts.length && !overflowQueuedAt.length) return;
  const now = Date.now();
  pruneExpiredPending(now);
  const alerts = pendingAlerts.splice(0, pendingAlerts.length).map((item) => item.alert);
  const overflowCount = overflowQueuedAt.splice(0, overflowQueuedAt.length).length;
  const totalQueued = alerts.length + overflowCount;
  if (!totalQueued) return;
  if (totalQueued === 1 && alerts.length === 1) {
    sender.send("watchlist:alert", alerts[0]);
    return;
  }
  sender.send("watchlist:alert-summary", {
    count: totalQueued,
    watchIds: [...new Set(alerts.map((alert) => alert.watchId).filter(Boolean))],
    alerts,
  });
}
function validId(value) {
  if (typeof value !== "string" || value.length > 100) throw new Error("Invalid Watchlist request");
  return value;
}
function registerWatchlistHandlers() {
  ipcMain.handle("watchlist:snapshot", () => monitor.getSnapshot());
  ipcMain.handle("watchlist:ready", ({ sender }) => {
    readyOwners.add(owner(sender));
    flushPendingAlerts(sender);
  });
  ipcMain.handle("watchlist:command", (_event, action, args) => monitor.command(action, args));
  ipcMain.handle("watchlist:refresh", () => monitor.refresh());
  ipcMain.handle("watchlist:claim", (event, eventId) => monitor.claimAutoJoin(validId(eventId), owner(event.sender)));
  ipcMain.handle("watchlist:cancel", (event, offerId) => monitor.cancelAutoJoin(validId(offerId), owner(event.sender)));
  ipcMain.handle("watchlist:confirm", (event, offerId) => monitor.confirmAutoJoin(validId(offerId), owner(event.sender)));
  ipcMain.handle("watchlist:resume-auto", () => monitor.resumeAutoJoin());
  ipcMain.handle("connection:begin", (event) => monitor.beginConnection(owner(event.sender)));
  ipcMain.handle("connection:finish", (event, id, launched) => {
    if (typeof launched !== "boolean") throw new Error("Invalid connection result");
    return monitor.finishConnection(validId(id), owner(event.sender), launched);
  });
  monitor.events.on("changed", (snapshot) => broadcast("watchlist:changed", snapshot));
  monitor.events.on("alert", (alert) => {
    if (readyOwners.size > 0) {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed() && !win.webContents.isDestroyed() && readyOwners.has(win.webContents.id)) {
          win.webContents.send("watchlist:alert", alert);
        }
      }
    } else {
      const now = Date.now();
      pruneExpiredPending(now);
      pendingAlerts.push({ alert, queuedAt: now });
      if (pendingAlerts.length > MAX_PENDING_ALERTS) {
        overflowQueuedAt.push(pendingAlerts.shift().queuedAt);
      }
    }
    notifications.deliver(alert);
  });
  monitor.events.on("offer", (offer) => broadcast("watchlist:offer", offer));
  monitor.events.on("connection-cancelled", (connection) => broadcast("connection:cancelled", connection));
}
async function startWatchlist() {
  const { powerMonitor } = require("electron");
  powerMonitor.on("suspend", () => monitor.sleep());
  powerMonitor.on("resume", () => monitor.wake());
  await monitor.configure(await settingsManager.loadSettingsAsync());
}
async function stopWatchlist() { pendingAlerts.length = 0; overflowQueuedAt.length = 0; readyOwners.clear(); notifications.close(); await monitor.stop(); }
module.exports = { registerWatchlistHandlers, startWatchlist, stopWatchlist };
