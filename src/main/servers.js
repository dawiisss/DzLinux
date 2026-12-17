const axios = require("axios");
const fs = require("node:fs");
const path = require("node:path");
const { app } = require("electron");
const { writeJsonAtomically } = require("./fileUtils");
const { canonicalHost, key: serverAddressKey, parseLegacy: parseFavoriteAddress } = require("./favoritesModel");
const { isBoundedString, isValidModId, isValidPort, validateServerAddress } = require("./validation");

const CACHE_FILE = path.join(app.getPath("userData"), "server_cache.json");
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MONETIZATION_CACHE_FILE = path.join(
  app.getPath("userData"),
  "monetization_cache.json",
);
const MONETIZATION_CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours
const VERIFIED_IPS_CACHE_FILE = path.join(
  app.getPath("userData"),
  "verified_ips_cache.json",
);
const VERIFIED_IPS_CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours
const MODS_METADATA_CACHE_FILE = path.join(
  app.getPath("userData"),
  "mods_metadata_cache.json",
);
const MODS_METADATA_CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours per entry
let modCacheRefreshQueue = Promise.resolve();
const activeModRefreshes = new Map();
let serverCacheWriteQueue = Promise.resolve();

async function loadServerCache() {
  try {
    const content = await fs.promises.readFile(CACHE_FILE, "utf8");
    const data = JSON.parse(content);
    if (
      data.schemaVersion === 2 &&
      data.timestamp &&
      Array.isArray(data.servers)
    ) {
      const servers = data.servers
        .filter((s) => s && s.isFavoritePlaceholder !== true && hasValidSourceAddress(s))
        .map((s, idx) => ({
          id: `custom-${String(s.ip).replace(/[.:]/g, "-")}-${s.port}`,
          isFavoritePlaceholder: false,
          originalIndex: idx,
          name: optionalText(s.name) || "Unknown Server",
          ip: canonicalHost(s.ip),
          port: Number(s.port),
          queryPort: s.queryPort || null,
          players: s.players || 0,
          maxPlayers: s.maxPlayers !== undefined ? s.maxPlayers : 60,
          reportedPlayers: Number.isInteger(s.reportedPlayers) && s.reportedPlayers >= 0 ? s.reportedPlayers : null,
          reportedCapacity: Number.isInteger(s.reportedCapacity) && s.reportedCapacity > 0 ? s.reportedCapacity : null,
          status: s.status || "offline",
          mods: normalizeSourceMods(s.mods),
          customList: s.customList !== false,
          ping: s.ping,
          country: optionalText(s.country, 20) || "",
          thirdPerson: s.thirdPerson !== false,
          modded: s.modded !== false,
          time: optionalText(s.time, 20) || "",
          map: optionalText(s.map, 100) || "",
          password: s.password === true,
          monetized: s.monetized,
          realPing: s.realPing,
          failedPing: s.failedPing,
        }));
      return { servers, fresh: Date.now() - data.timestamp < CACHE_TTL_MS };
    }
  } catch (e) {
    if (e.code !== "ENOENT") {
      console.error("Failed to load server cache:", e.message);
    }
  }
  return null;
}

async function saveServerCache(servers, isAborted = () => false) {
  const sourceEntries = Array.isArray(servers)
    ? servers.filter((s) => s && s.isFavoritePlaceholder !== true)
    : [];
  const optimized = sourceEntries.map((s) => {
    const opt = {
      name: s.name,
      ip: s.ip,
      port: s.port,
    };
    if (s.queryPort) opt.queryPort = s.queryPort;
    if (s.players) opt.players = s.players;
    if (s.maxPlayers !== undefined && s.maxPlayers !== 60) opt.maxPlayers = s.maxPlayers;
    if (s.reportedPlayers != null) opt.reportedPlayers = s.reportedPlayers;
    if (s.reportedCapacity != null) opt.reportedCapacity = s.reportedCapacity;
    if (s.status && s.status !== "offline") opt.status = s.status;
    if (s.mods && s.mods.length > 0) opt.mods = s.mods;
    if (s.customList === false) opt.customList = false;
    if (s.ping !== undefined) opt.ping = s.ping;
    if (s.country) opt.country = s.country;
    if (s.thirdPerson === false) opt.thirdPerson = false;
    if (s.modded === false) opt.modded = false;
    if (s.time) opt.time = s.time;
    if (s.map) opt.map = s.map;
    if (s.password === true) opt.password = true;
    if (s.monetized) opt.monetized = s.monetized;
    if (s.realPing !== undefined) opt.realPing = s.realPing;
    if (s.failedPing) opt.failedPing = s.failedPing;
    return opt;
  });

  const writeOp = serverCacheWriteQueue.then(async () => {
    if (isAborted()) return;
    try {
      await writeJsonAtomically(CACHE_FILE, {
        schemaVersion: 2,
        timestamp: Date.now(),
        servers: optimized,
      });
    } catch (e) {
      console.error("Failed to write server cache", e.message);
    }
  });
  serverCacheWriteQueue = writeOp.catch(() => {});
  return writeOp;
}

async function loadMonetizationCache() {
  try {
    const content = await fs.promises.readFile(MONETIZATION_CACHE_FILE, "utf8");
    const data = JSON.parse(content);
    if (
      data.timestamp &&
      Date.now() - data.timestamp < MONETIZATION_CACHE_TTL &&
      Array.isArray(data.ips)
    ) {
      return new Set(data.ips);
    }
  } catch (e) {
    if (e.code !== "ENOENT") {
      console.error("Failed to load monetization cache:", e.message);
    }
  }
  return null;
}

async function saveMonetizationCache(monetizedSet) {
  try {
    await writeJsonAtomically(MONETIZATION_CACHE_FILE, {
      timestamp: Date.now(),
      ips: [...monetizedSet],
    });
  } catch (e) {
    console.error("Failed to write monetization cache", e.message);
  }
}

// Load the persistent mods & metadata cache, returning a Map of IP:port -> entry
// Each entry has its own timestamp; entries older than MODS_METADATA_CACHE_TTL are evicted
async function loadModsMetadataCache() {
  try {
    const content = await fs.promises.readFile(MODS_METADATA_CACHE_FILE, "utf8");
    const data = JSON.parse(content);
    if (data && data.entries) {
      const now = Date.now();
      const validEntries = new Map();
      for (const [key, entry] of Object.entries(data.entries)) {
        // Only include entries that haven't expired yet
        if (
          entry?.timestamp &&
          now - entry.timestamp < MODS_METADATA_CACHE_TTL
        ) {
          let canonicalKey;
          try { canonicalKey = serverAddressKey(parseFavoriteAddress(key)); }
          catch { continue; }
          if ((validEntries.get(canonicalKey)?.timestamp ?? 0) < entry.timestamp) {
            validEntries.set(canonicalKey, { ...normalizeSourceMetadata(entry), timestamp: entry.timestamp });
          }
        }
      }
      console.log(
        `Loaded mods metadata cache with ${validEntries.size} valid entries`,
      );
      return validEntries;
    }
  } catch (e) {
    if (e.code !== "ENOENT") {
      console.error("Failed to read mods metadata cache:", e.message);
    }
  }
  return new Map();
}

// Save the full mods metadata cache map to disk
async function saveModsMetadataCache(entriesMap) {
  try {
    const entries = {};
    for (const [key, value] of entriesMap) {
      entries[key] = value;
    }
    await writeJsonAtomically(MODS_METADATA_CACHE_FILE, {
      timestamp: Date.now(),
      entries,
    });
    console.log(
      `Saved mods metadata cache with ${Object.keys(entries).length} entries`,
    );
  } catch (e) {
    console.error("Failed to write mods metadata cache:", e.message);
  }
}

// Refresh mods & metadata for a single server by querying via GameDig A2S
// Updates only that server's entry in the persistent cache, leaves other entries intact
async function refreshServerModCache(ip, port, queryPort) {
  let key;
  const request = new AbortController();
  try {
    key = serverAddressKey({ ip, port });
    activeModRefreshes.get(key)?.abort();
    activeModRefreshes.set(key, request);

    console.log(`Refreshing mods cache for ${key} via GameDig...`);
    const { queryServerGameDig } = require("./serverQuery");
    const result = await queryServerGameDig(ip, port, queryPort, request.signal, { requireMods: true });

    // Failure is not evidence that a server is vanilla. Preserve the cache.
    if (request.signal.aborted || !Array.isArray(result?.mods)) return null;
    const timestamp = Date.now();

    const update = modCacheRefreshQueue.then(async () => {
      if (request.signal.aborted) return null;
      const cache = await loadModsMetadataCache();
      if (request.signal.aborted) return null;
      const entry = {
        timestamp,
        mods: normalizeSourceMods(result.mods),
        country: cache.get(key)?.country || "",
        thirdPerson: result.thirdPerson,
        password: !!result.password,
        time: result.time || "",
        modded: result.modded,
        map: result.map || "",
      };
      cache.set(key, entry);
      await saveModsMetadataCache(cache);
      console.log(
        `Mods cache refreshed for ${key}: ${entry.mods.length} mods found`,
      );
      return entry;
    });
    modCacheRefreshQueue = update.catch(() => {});
    return await update;
  } catch (e) {
    console.error(`Failed to refresh mods cache for ${ip}:${port}:`, e.message);
    return null;
  } finally {
    if (activeModRefreshes.get(key) === request) activeModRefreshes.delete(key);
  }
}

async function axiosGetWithRetry(url, options = {}, retries = 3) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await axios.get(url, {
        maxContentLength: 20 * 1024 * 1024,
        maxBodyLength: 20 * 1024 * 1024,
        ...options,
        timeout: options.timeout || 10000,
      });
    } catch (err) {
      const isClientError = err.response && err.response.status >= 400 && err.response.status < 500;
      if (attempt === retries || isClientError) throw err;
      const delay = Math.pow(2, attempt) * 500;
      console.log(`Retry ${attempt}/${retries} for ${url} after ${delay}ms`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

async function fetchHostedServers() {
  const primaryUrl =
    "https://cdn.jsdelivr.net/gh/dawiisss/DzLinux@main/hosted_servers.json";
  const fallbackUrl =
    "https://raw.githubusercontent.com/dawiisss/DzLinux/main/hosted_servers.json";

  for (const [url, headers] of [
    [primaryUrl, { "Cache-Control": "no-cache", "Accept-Encoding": "identity" }],
    [fallbackUrl, undefined],
  ]) {
    try {
      const { data } = await axiosGetWithRetry(url, { timeout: 5000, headers }, 2);
      if (Array.isArray(data)) {
        const valid = filterValidSourceServers(data);
        if (valid.length > 0) return valid;
      }
      console.warn(`Invalid hosted server list from ${url}`);
    } catch (error) {
      console.warn(`Failed to load hosted servers from ${url}:`, error.message);
    }
  }
  return null;
}

async function loadLocalCustomServers() {
  try {
    const userDataPath = app.getPath("userData");
    const customServersPath = path.join(userDataPath, "custom_servers.json");
    const exists = await fs.promises.access(customServersPath).then(() => true).catch(() => false);
    if (exists) {
      console.log("Loading custom_servers.json...");
      const content = await fs.promises.readFile(customServersPath, "utf8");
      const customData = JSON.parse(content);
      if (Array.isArray(customData)) {
        return customData;
      }
    }
  } catch (err) {
    console.error("Failed to parse custom_servers.json:", err.message);
  }
  return [];
}

const MAX_SERVER_NAME_LENGTH = 200;

function optionalText(value, maxLength = MAX_SERVER_NAME_LENGTH) {
  return isBoundedString(value, maxLength) ? value : undefined;
}

function hasValidSourceAddress(entry) {
  const validPort = (port) => (typeof port === "number" || typeof port === "string") && isValidPort(port);
  return validateServerAddress(entry) && validPort(entry.port) &&
    (entry.queryPort == null || validPort(entry.queryPort));
}

function normalizeSourceMods(mods) {
  return Array.isArray(mods) ? mods.filter((mod) => isValidModId(mod?.id)).map((mod) => ({
    id: String(mod.id), name: optionalText(mod.name) || `Mod ${mod.id}`,
  })) : [];
}

function normalizeSourceMetadata(entry) {
  const metadata = {};
  for (const [field, limit] of [["country", 20], ["time", 20], ["map", 100]]) {
    const value = optionalText(entry[field], limit);
    if (value !== undefined) metadata[field] = value;
  }
  for (const field of ["thirdPerson", "modded", "password"]) {
    if (typeof entry[field] === "boolean") metadata[field] = entry[field];
  }
  if (Array.isArray(entry.mods)) metadata.mods = normalizeSourceMods(entry.mods);
  return metadata;
}

// Hosted and custom lists are external input: drop entries whose address
// could not be queried or launched instead of letting one bad row break the
// whole list.
function filterValidSourceServers(entries) {
  const valid = entries
    .map(normalizeSourceServer)
    .filter(
      (entry) =>
        hasValidSourceAddress(entry) &&
        (entry.mods === undefined || Array.isArray(entry.mods)) &&
        // A missing name falls back to "Unknown Server"; any other non-string
        // would throw when the renderer searches the list.
        (entry.name === undefined ||
          entry.name === null ||
          isBoundedString(entry.name, MAX_SERVER_NAME_LENGTH)),
    )
    .map(({ ip, port, queryPort, name, ...metadata }) => ({
      ip: canonicalHost(ip),
      port: Number(port),
      ...(queryPort !== undefined && { queryPort: queryPort === null ? null : Number(queryPort) }),
      ...(name !== undefined && { name }),
      ...normalizeSourceMetadata(metadata),
    }));
  if (valid.length !== entries.length) {
    console.warn(
      `Skipped ${entries.length - valid.length} hosted/custom server entries with an invalid address, name, or mod list.`,
    );
  }
  return valid;
}

// 0 and "" mean "no query port" in hand-written lists, not an invalid server.
function normalizeSourceServer(entry) {
  if (entry && (entry.queryPort === 0 || entry.queryPort === "")) {
    return { ...entry, queryPort: null };
  }
  return entry;
}

function buildPhonebookServers(allCustomData, modsMetadataCache, serversMap) {
  const servers = [];
  allCustomData.forEach((custom) => {
    const mapKey = `${custom.ip}:${custom.port}`;
    const cachedEntry = modsMetadataCache.get(mapKey);
    const existingIdx = serversMap.has(mapKey) ? serversMap.get(mapKey) : -1;
    if (existingIdx !== -1 && servers[existingIdx]) {
      servers[existingIdx] = {
        ...servers[existingIdx],
        ...custom,
        customList: true,
        originalIndex: existingIdx,
      };
    } else {
      servers.push({
        id: `custom-${String(custom.ip).replace(/[.:]/g, "-")}-${custom.port}`,
        originalIndex: servers.length,
        name: custom.name || "Unknown Server",
        ip: custom.ip,
        port: custom.port,
        queryPort: custom.queryPort || null,
        players: 0,
        maxPlayers: 60,
        reportedPlayers: null,
        reportedCapacity: null,
        status: "offline",
        mods: custom.mods || [],
        customList: true,
        ping: undefined,
        country:
          custom.country || (cachedEntry ? cachedEntry.country : "") || "",
        thirdPerson: custom.thirdPerson !== false,
        modded: Boolean(custom.mods?.length) || custom.modded !== false,
        time: custom.time || (cachedEntry ? cachedEntry.time : "") || "",
        map: custom.map || (cachedEntry ? cachedEntry.map : "") || "",
        password:
          custom.password !== undefined
            ? custom.password
            : (cachedEntry && cachedEntry.password !== undefined
                ? cachedEntry.password
                : false),
      });
      serversMap.set(mapKey, servers.length - 1);
    }
  });
  return servers;
}

function injectFavoritesPlaceholders(servers, favorites, serversMap) {
  if (Array.isArray(favorites) && favorites.length > 0) {
    const added = [];
    const seen = new Set(serversMap.keys());
    favorites.forEach((fav) => {
      // Settings preserve invalid/legacy Favorites for recovery. This read-only
      // projection must not let one invalid entry discard the entire server list.
      let address;
      try { address = parseFavoriteAddress(fav); }
      catch { return; }
      const { ip, port, queryPort } = address;
      const mapKey = `${ip}:${port}`;
      const exists = seen.has(mapKey);
      if (!exists) {
        seen.add(mapKey);
        added.push({
          id: `fav-${String(ip).replace(/[.:]/g, "-")}-${port}`,
          isFavoritePlaceholder: true,
          name: typeof fav.name === "string" && fav.name.trim() ? fav.name.slice(0, 200) : "Favorited Server",
          ip: ip,
          port: port,
          queryPort,
          players: 0,
          maxPlayers: 60,
          reportedPlayers: null,
          reportedCapacity: null,
          status: "offline",
          mods: [],
          customList: true,
          ping: undefined,
          country: "",
          thirdPerson: true,
          modded: true,
          time: "",
          map: "",
        });
      }
    });

    if (added.length > 0) {
      // Shift existing indices in serversMap and originalIndex on server objects
      for (const [key, value] of serversMap.entries()) {
        serversMap.set(key, value + added.length);
      }
      servers.forEach((s) => {
        if (s.originalIndex !== undefined) {
          s.originalIndex += added.length;
        }
      });
      // Register new indices in serversMap and set originalIndex on placeholders
      added.forEach((item, idx) => {
        item.originalIndex = idx;
        const mapKey = `${item.ip}:${item.port}`;
        serversMap.set(mapKey, idx);
      });
      // Prepend to servers array
      servers.unshift(...added);
    }
  }
}

async function loadMonetizationList(allowNetwork) {
  try {
    let monetizedSet = await loadMonetizationCache();
    if (monetizedSet) {
      console.log(
        `Using cached monetization list (${monetizedSet.size} servers).`,
      );
    } else if (allowNetwork) {
      console.log("Fetching Monetization List from GitHub...");
      try {
        const ghRes = await axios.get(
          "https://raw.githubusercontent.com/dawiisss/DzLinux/main/monetized_ips.json",
          { timeout: 5000, maxContentLength: 5 * 1024 * 1024, maxBodyLength: 5 * 1024 * 1024 }
        );
        let ips = ghRes.data;
        if (typeof ips === 'string') {
          try { ips = JSON.parse(ips); } catch {}
        }
        if (!Array.isArray(ips)) throw new Error("Invalid format from GitHub");
        monetizedSet = new Set(ips);
      } catch (err) {
        console.warn("GitHub fetch failed, falling back to old.bohemia.net:", err.message);
        const bohemiaRes = await axios.get(
          "https://old.bohemia.net/monetization/approved/dayz",
          { timeout: 5000, maxContentLength: 5 * 1024 * 1024, maxBodyLength: 5 * 1024 * 1024 },
        );
        const html = bohemiaRes.data;
        monetizedSet = new Set();
        const regex = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\s*:\s*(\d+)/g;
        let match;
        while ((match = regex.exec(html)) !== null) {
          monetizedSet.add(`${match[1]}:${match[2]}`);
        }
      }
      await saveMonetizationCache(monetizedSet);
      console.log(
        `Successfully tagged ${monetizedSet.size} monetized servers.`,
      );
    }

    return monetizedSet;
  } catch (e) {
    console.error("Failed to fetch monetization list:", e.message);
    return null;
  }
}

function applyMonetization(servers, monetizedSet) {
  if (!monetizedSet?.size) return;
  for (const server of servers) {
    if (monetizedSet.has(`${server.ip}:${server.port}`)) server.monetized = true;
  }
}

async function loadVerifiedIpsCache() {
  try {
    const content = await fs.promises.readFile(VERIFIED_IPS_CACHE_FILE, "utf8");
    const data = JSON.parse(content);
    if (
      data.timestamp &&
      Date.now() - data.timestamp < VERIFIED_IPS_CACHE_TTL &&
      Array.isArray(data.servers)
    ) {
      return data.servers;
    }
  } catch (e) {
    if (e.code !== "ENOENT") {
      console.error("Failed to load verified IPs cache:", e.message);
    }
  }
  return null;
}

async function saveVerifiedIpsCache(verifiedServers) {
  try {
    await writeJsonAtomically(VERIFIED_IPS_CACHE_FILE, {
      timestamp: Date.now(),
      servers: verifiedServers,
    });
  } catch (e) {
    console.error("Failed to write verified IPs cache", e.message);
  }
}

async function fetchAndApplyVerifiedIps(servers, allowNetwork) {
  try {
    let verifiedServers = await loadVerifiedIpsCache();
    if (verifiedServers) {
      console.log(
        `Using cached verified IPs list (${verifiedServers.length} servers).`,
      );
    } else if (allowNetwork) {
      console.log("Fetching Verified IPs List...");
      const res = await axios.get(
        "https://raw.githubusercontent.com/dawiisss/DzLinux/main/verified_ips.json",
        { timeout: 5000, maxContentLength: 5 * 1024 * 1024, maxBodyLength: 5 * 1024 * 1024 },
      );
      verifiedServers = res.data?.verified_servers;
      if (Array.isArray(verifiedServers)) {
        await saveVerifiedIpsCache(verifiedServers);
        console.log(
          `Successfully fetched ${verifiedServers.length} verified servers.`,
        );
      }
    }

    if (Array.isArray(verifiedServers)) {
      const verifiedMap = new Map();
      verifiedServers.forEach(v => {
        if (v && typeof v === "object" && v.ip && v.port && v.community) {
          verifiedMap.set(`${v.ip}:${v.port}`, v.community);
        }
      });
      servers.forEach((s) => {
        const community = verifiedMap.get(`${s.ip}:${s.port}`);
        if (community) {
          s.verifiedCommunity = community;
        }
      });
    }
  } catch (e) {
    console.error("Failed to fetch verified IPs list:", e.message);
  }
}

let currentGenerationId = null;
let unnumberedGenerationSeq = 0;

async function projectUserServerView(sourceServers, settings, isAborted, allowNetwork, modsMetadataCache, monetizedSet) {
  const serversMap = new Map();
  const projected = [];
  for (const s of sourceServers) {
    const serverKey = `${s.ip}:${s.port}`;
    const idx = serversMap.get(serverKey) ?? projected.length;
    const clone = {
      ...s,
      id: `custom-${String(s.ip).replace(/[.:]/g, "-")}-${s.port}`,
      isFavoritePlaceholder: false,
      originalIndex: idx,
      mods: [...(s.mods || [])],
      modded: s.modded || Boolean(s.mods?.length),
    };
    delete clone.verifiedCommunity;
    serversMap.set(serverKey, idx);
    projected[idx] = clone;
  }

  injectFavoritesPlaceholders(projected, settings?.favorites, serversMap);
  if (isAborted()) return [];
  for (const server of projected) {
    const entry = modsMetadataCache?.get(`${server.ip}:${server.port}`);
    if (!Array.isArray(entry?.mods)) continue;
    server.mods = [...entry.mods];
    server.modded = entry.modded ?? entry.mods.length > 0;
    server.hasQueriedMods = true;
    server.modQueryFailed = false;
    server.modsVerifiedAt = entry.timestamp;
  }

  // Cached directories skip the source lookup. A null result means the
  // refresh already tried both providers, so don't retry for favorites.
  const placeholders = projected.filter((server) => server.isFavoritePlaceholder);
  if (placeholders.length > 0) {
    if (monetizedSet === undefined) monetizedSet = await loadMonetizationList(allowNetwork);
    if (isAborted()) return [];
    applyMonetization(placeholders, monetizedSet);
  }

  if (settings?.enableTrustScore !== false) {
    await fetchAndApplyVerifiedIps(projected, allowNetwork);
    if (isAborted()) return [];
  }

  return projected;
}

async function fetchDayZServers(arg1, arg2) {
  const onBatchReceived = typeof arg1 === "function" ? arg1 : null;
  const generationId = typeof arg1 === "function" ? arg2 : arg1;
  const effectiveGenerationId =
    generationId !== undefined ? generationId : Symbol(`fetch-${++unnumberedGenerationSeq}`);
  currentGenerationId = effectiveGenerationId;
  const isAborted = () => currentGenerationId !== effectiveGenerationId;
  const cancelled = { servers: [], hostedAvailable: false };

  async function finish(source, settings, hostedAvailable, modsMetadataCache, monetizedSet) {
    const servers = await projectUserServerView(
      source,
      settings,
      isAborted,
      hostedAvailable,
      modsMetadataCache,
      monetizedSet,
    );
    if (isAborted()) return cancelled;
    if (onBatchReceived && servers.length) onBatchReceived(servers, generationId);
    return { servers, hostedAvailable };
  }

  const settingsManager = require("./settings");
  const [cachedSource, settings] = await Promise.all([
    loadServerCache(),
    settingsManager.loadSettingsAsync(),
  ]);
  if (isAborted()) return cancelled;
  if (cachedSource?.fresh) {
    const modsMetadataCache = await loadModsMetadataCache();
    if (isAborted()) return cancelled;
    return finish(cachedSource.servers, settings, true, modsMetadataCache);
  }

  const [hostedData, customData, modsMetadataCache] = await Promise.all([
    fetchHostedServers(),
    loadLocalCustomServers(),
    loadModsMetadataCache(),
  ]);
  if (isAborted()) return cancelled;

  const custom = filterValidSourceServers(customData);
  if (hostedData === null) {
    const fallback = cachedSource?.servers?.length
      ? cachedSource.servers
      : buildPhonebookServers(custom, modsMetadataCache, new Map());
    return finish(fallback, settings, false, modsMetadataCache);
  }

  const sourceServers = buildPhonebookServers(hostedData.concat(custom), modsMetadataCache, new Map());
  const monetizedSet = await loadMonetizationList(true);
  if (isAborted()) return cancelled;
  applyMonetization(sourceServers, monetizedSet);
  if (sourceServers.length > 0) {
    await saveServerCache(sourceServers, isAborted);
  }
  if (isAborted()) return cancelled;
  return finish(sourceServers, settings, true, modsMetadataCache, monetizedSet);
}

module.exports = {
  fetchDayZServers,
  refreshServerModCache,
  axiosGetWithRetry,
  filterValidSourceServers,
};
