// Server query IPC handlers: server list fetch, A2S mod queries, and the
// background ping pipeline with per-request and per-generation cancellation.

const { ipcMain } = require("electron");
const serverManager = require("../servers");
const { pingServer, queryServerGameDig } = require("../serverQuery");
const { isValidIpOrHost, isValidPort } = require("../validation");

const activePingRequests = new Map();
const senderPingRequests = new WeakMap();

function trackSenderRequest(sender, requestId, controller) {
  if (!sender) return () => {};
  let bucket = senderPingRequests.get(sender);
  if (!bucket) {
    bucket = new Set();
    senderPingRequests.set(sender, bucket);
    const abortAll = () => {
      for (const entry of bucket) {
        entry.controller.abort();
        if (activePingRequests.get(entry.requestId) === entry.controller) {
          activePingRequests.delete(entry.requestId);
        }
      }
      bucket.clear();
    };
    if (typeof sender.once === "function") {
      sender.once("destroyed", abortAll);
    }
    if (typeof sender.on === "function") {
      sender.on("did-start-loading", abortAll);
    }
  }
  const entry = { requestId, controller };
  bucket.add(entry);
  return () => bucket.delete(entry);
}

function registerServerHandlers() {
  ipcMain.handle("fetch-servers", async (_event, generationId) => {
    return serverManager.fetchDayZServers(generationId);
  });
  ipcMain.handle("query-mods", async (event, ip, port, queryPort, requestId) => {
    if (
      !isValidIpOrHost(ip) ||
      !isValidPort(port) ||
      (queryPort !== null && queryPort !== undefined && !isValidPort(queryPort))
    ) {
      return null;
    }
    if (typeof requestId !== "string" || requestId.length > 200) {
      const result = await queryServerGameDig(ip, port, queryPort, undefined, { requireMods: true });
      return result && Array.isArray(result.mods) ? result.mods : null;
    }
    const existing = activePingRequests.get(requestId);
    if (existing) {
      existing.abort();
    }
    const request = new AbortController();
    activePingRequests.set(requestId, request);
    const untrack = trackSenderRequest(event?.sender, requestId, request);
    try {
      const result = await queryServerGameDig(ip, port, queryPort, request.signal, { requireMods: true });
      return request.signal.aborted || !Array.isArray(result?.mods) ? null : result.mods;
    } finally {
      untrack();
      if (activePingRequests.get(requestId) === request) {
        activePingRequests.delete(requestId);
      }
    }
  });
  ipcMain.handle("refresh-mod-cache", async (_event, ip, port, queryPort) => {
    if (
      !isValidIpOrHost(ip) ||
      !isValidPort(port) ||
      (queryPort !== null && queryPort !== undefined && !isValidPort(queryPort))
    ) {
      return null;
    }
    const result = await serverManager.refreshServerModCache(
      ip,
      port,
      queryPort,
    );
    return result ? { mods: result.mods, modded: result.modded, modsVerifiedAt: result.timestamp } : null;
  });
  ipcMain.handle("ping-server", async (event, ip, port, queryPort, requestId) => {
    if (
      !isValidIpOrHost(ip) ||
      !isValidPort(port) ||
      (queryPort !== null && queryPort !== undefined && !isValidPort(queryPort))
    ) {
      return null;
    }
    const id = typeof requestId === "string" && requestId.length <= 200
      ? requestId
      : null;
    if (!id) return pingServer(ip, port, queryPort);

    const existing = activePingRequests.get(id);
    if (existing) {
      existing.abort();
    }
    const request = new AbortController();
    activePingRequests.set(id, request);
    const untrack = trackSenderRequest(event?.sender, id, request);
    try {
      const result = await pingServer(ip, port, queryPort, request.signal);
      return request.signal.aborted ? null : result;
    } finally {
      untrack();
      if (activePingRequests.get(id) === request) {
        activePingRequests.delete(id);
      }
    }
  });
  ipcMain.on("cancel-ping-generation", (_event, generationId) => {
    if (typeof generationId !== "number" && typeof generationId !== "string") return;
    const prefix = `${generationId}:`;
    for (const [requestId, request] of activePingRequests) {
      if (requestId.startsWith(prefix)) request.abort();
    }
  });
  ipcMain.on("cancel-ping-request", (_event, requestId) => {
    if (typeof requestId !== "string") return;
    const request = activePingRequests.get(requestId);
    if (request) request.abort();
  });
}

module.exports = {
  registerServerHandlers,
};
