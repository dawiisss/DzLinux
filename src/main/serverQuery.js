const { GameDig } = require("gamedig");
const { canonicalHost, isValidPort } = require("./validation");
const { key: addressKey, parseLegacy } = require("./favoritesModel");
const { matchesGamePort, queryHost } = require("../shared/queryPort");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { writeJsonAtomically } = require("./fileUtils");
const { createQueryLimiter } = require("./queryLimiter");
const queryLimiter = createQueryLimiter();

let userDataPath;
try {
  const { app } = require("electron");
  userDataPath = app.getPath("userData");
} catch {
  userDataPath = path.join(os.homedir(), ".config", "dzlinux");
}

const QUERY_PORT_CACHE_FILE = path.join(userDataPath, "query_port_cache.json");
const QUERY_PORT_CACHE_TTL = 30 * 24 * 60 * 60 * 1000; // 30 days per entry
const QUERY_PORT_CACHE_MAX_ENTRIES = 5000;

// Query results are hints. Only local configuration can establish forwarding.
const queryPortCache = new Map();
const forwardedPorts = new Map();
let cacheLoadPromise = null;
let cacheLoaded = false;

async function loadForwardedPorts() {
  try {
    const file = path.join(userDataPath, "custom_servers.json");
    const servers = JSON.parse(await fs.promises.readFile(file, "utf8"));
    if (!Array.isArray(servers)) return;
    for (const server of servers) {
      if (!isValidPort(server?.queryPort) || !isValidPort(server.advertisedGamePort)) continue;
      let key;
      try { key = addressKey(server); }
      catch { continue; }
      forwardedPorts.set(key, {
        queryPort: Number(server.queryPort),
        advertisedGamePort: Number(server.advertisedGamePort),
      });
    }
  } catch (error) {
    if (error.code !== "ENOENT") console.warn("Could not load custom query mappings:", error.message);
  }
}

async function loadQueryPorts() {
  try {
    const data = JSON.parse(await fs.promises.readFile(QUERY_PORT_CACHE_FILE, "utf8"));
    const now = Date.now();
    for (const [rawKey, entry] of Object.entries(data?.entries || {})) {
      if (!isValidPort(entry?.port) || !Number.isFinite(entry.timestamp) ||
          now - entry.timestamp >= QUERY_PORT_CACHE_TTL) continue;
      let key;
      try { key = addressKey(parseLegacy(rawKey)); }
      catch { continue; }
      if ((queryPortCache.get(key)?.timestamp ?? 0) >= entry.timestamp) continue;
      // Older versions inferred advertisedGamePort from mismatching replies.
      // Retain the endpoint, but never let that inference override identity.
      queryPortCache.set(key, { port: Number(entry.port), timestamp: entry.timestamp });
    }
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Failed to read query port cache:", error.message);
  }
}

async function ensureQueryPortCacheLoaded() {
  if (cacheLoaded) return;
  if (cacheLoadPromise) return cacheLoadPromise;

  cacheLoadPromise = Promise.all([loadQueryPorts(), loadForwardedPorts()])
    .finally(() => {
      cacheLoaded = true;
      cacheLoadPromise = null;
    });

  return cacheLoadPromise;
}

let currentWritePromise = Promise.resolve();
let writePending = false;
let writeTimeout = null;

function triggerWrite() {
  writePending = true;
  if (writeTimeout) return;

  writeTimeout = setTimeout(() => {
    writeTimeout = null;
    performWrite();
  }, 1000);
}

function performWrite() {
  if (!writePending) return;
  writePending = false;

  currentWritePromise = currentWritePromise.then(async () => {
    try {
      await writeJsonAtomically(QUERY_PORT_CACHE_FILE, {
        timestamp: Date.now(),
        entries: Object.fromEntries(queryPortCache),
      });
    } catch (e) {
      console.error("Failed to write query port cache:", e.message);
    }
  });
}

function saveQueryPortCacheEntry(cacheKey, port) {
  queryPortCache.set(cacheKey, { port, timestamp: Date.now() });

  // Evict oldest entries when the cache exceeds the max size.
  // Map preserves insertion order, so the first entry is the oldest.
  while (queryPortCache.size > QUERY_PORT_CACHE_MAX_ENTRIES) {
    const oldestKey = queryPortCache.keys().next().value;
    queryPortCache.delete(oldestKey);
  }

  triggerWrite();
}

function deleteQueryPortCacheEntry(cacheKey) {
  queryPortCache.delete(cacheKey);
  triggerWrite();
}

module.exports = {
  // Population/ping sweeps do not need the player roster or Workshop rules.
  pingServer: (ip, port, queryPort, signal, discover = false) =>
    queryServerGameDig(ip, port, queryPort, signal, { infoOnly: true, discover }),
  queryServerGameDig,
  getCacheWriteQueue: () => {
    if (writeTimeout) {
      clearTimeout(writeTimeout);
      writeTimeout = null;
      performWrite();
    }
    return currentWritePromise;
  },
};

function parseGameDigState(state, qp, requireMods) {
  // A2S_INFO includes population even when the player roster is omitted.
  const players = Number.isInteger(state.numplayers)
    ? state.numplayers
    : Number.isInteger(state.raw?.numplayers)
      ? state.raw.numplayers
      : state.players?.length || 0;
  // Watch conditions use reported values, never display fallbacks.
  const reportedPlayers = Number.isInteger(state.numplayers) && state.numplayers >= 0
    ? state.numplayers : Number.isInteger(state.raw?.numplayers) && state.raw.numplayers >= 0
      ? state.raw.numplayers : null;
  const reportedCapacity = Number.isInteger(state.maxplayers) && state.maxplayers > 0 ? state.maxplayers : null;
  const raw = state.raw || {};

  let mods = null;
  if (Array.isArray(raw.dayzMods)) {
    const { isValidModId } = require("./validation");
    mods = raw.dayzMods
      .filter((m) => m && isValidModId(m.workshopId))
      .slice(0, 500)
      .map((m) => ({
        id: String(m.workshopId),
        name: typeof m.title === "string" && m.title.trim()
          ? m.title.slice(0, 200)
          : `Mod ${m.workshopId}`,
      }));
  } else if (raw.dayzMods && typeof raw.dayzMods === "object" &&
             Object.keys(raw.dayzMods).length === 0) {
    // GameDig uses an empty object for an empty, successfully read payload.
    mods = [];
  }
  if (requireMods && mods === null) return null;

  let time = "";
  const tags = raw.tags || {};
  const tagValues = Array.isArray(tags) ? tags : Object.values(tags);
  for (const t of tagValues) {
    if (typeof t === "string" && /^\d{1,2}:\d{2}$/.test(t)) {
      time = t;
      break;
    }
  }

  const thirdPerson = !tagValues.includes("no3rd");
  const modded = tagValues.includes("mod") || Boolean(mods?.length);
  const rawMap = state.map || raw.rules?.island;
  const map = typeof rawMap === "string" ? rawMap.slice(0, 100) : "";

  return {
    ping: state.ping,
    players,
    maxPlayers: state.maxplayers || 60,
    reportedPlayers,
    reportedCapacity,
    queryPort: qp,
    name: typeof state.name === "string" ? state.name.slice(0, 200) : state.name,
    status: "online",
    mods,
    time,
    map,
    thirdPerson,
    modded,
    password: state.password || false,
  };
}

// A confirmed mapping takes priority over cached and directory endpoints.
// Detailed queries can also discover a new endpoint if those fail.
async function queryServerGameDig(ip, port, queryPort, signal, {
  infoOnly = false, discover = false, requireMods = false, mapping = null,
} = {}) {
  if (signal?.aborted) return null;
  const settingsMod = require("./settings");
  const concurrency =
    typeof settingsMod.getCachedQueryConcurrency === "function"
      ? settingsMod.getCachedQueryConcurrency()
      : (await settingsMod.loadSettingsAsync()).queryConcurrency;
  queryLimiter.setLimit(Number.isInteger(concurrency)
    ? Math.min(500, Math.max(10, concurrency)) : 150);
  await ensureQueryPortCacheLoaded();
  if (signal?.aborted) return null;
  const p = parseInt(port, 10);
  if (typeof ip !== "string") return null;
  ip = canonicalHost(ip);
  const cacheKey = `${ip}:${p}`;
  const host = queryHost(ip);

  // Read from the module-level singleton — never loads from disk mid-flight
  const cached = queryPortCache.get(cacheKey);
  const cachedPort = cached ? cached.port : null;
  const activeMapping = mapping || forwardedPorts.get(cacheKey);

  // A recovered cached port is preferable to a potentially stale hosted port
  // during bulk sweeps. Detailed queries still discover all fallback ports.
  const queryPorts = [];
  const preferredPorts = infoOnly ? [cachedPort, queryPort] : [queryPort, cachedPort];
  if (activeMapping) preferredPorts.unshift(activeMapping.queryPort ?? activeMapping.port);
  for (const candidate of preferredPorts) {
    const qp = Number(candidate);
    if (Number.isInteger(qp) && qp > 0 && qp <= 65535 && !queryPorts.includes(qp)) {
      queryPorts.push(qp);
    }
  }

  // Do not scan five extra ports for every offline entry in a 15,000-server
  // sweep. Unlisted addresses and explicit mod queries retain discovery.
  const discoverPorts = discover || !infoOnly || queryPorts.length === 0;
  for (const candidate of discoverPorts ? [p, p + 1, p + 2, p + 3, 27016] : []) {
    if (
      candidate > 0 &&
      candidate <= 65535 &&
      !queryPorts.includes(candidate)
    ) {
      queryPorts.push(candidate);
    }
  }

  for (const qp of queryPorts) {
    if (signal?.aborted) return null;
    try {
      const state = await queryLimiter.run(() => GameDig.query({
        type: "dayz",
        host,
        port: qp,
        maxRetries: 1,
        socketTimeout: infoOnly ? 1000 : 2000,
        attemptTimeout: infoOnly ? 2000 : 10000,
        givenPortOnly: true,
        requestPlayers: false,
        requestRules: !infoOnly,
      }), signal);
      if (signal?.aborted || !state) return null;
      if (!matchesGamePort(state, p, qp, queryPort, activeMapping)) {
        if (qp === cachedPort) deleteQueryPortCacheEntry(cacheKey);
        continue;
      }

      const parsed = parseGameDigState(state, qp, requireMods);
      if (!parsed) continue;

      if (qp !== cachedPort) saveQueryPortCacheEntry(cacheKey, qp);

      return parsed;
    } catch {
      if (signal?.aborted) return null;
      // Evict the stale endpoint so discovery can replace it.
      if (cachedPort !== null && qp === cachedPort) {
        deleteQueryPortCacheEntry(cacheKey);
      }
    }
  }
  return null;
}
