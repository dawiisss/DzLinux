import { favoriteKey } from "../favoriteIdentity.js";
import { state, markServerDataChanged } from "../state.js";
import { refreshLocalModsCache } from "../modManager.js";
import { serverPassesFilters } from "./serverBrowserCore.js";
import {
  buildServerRow,
  updateServerRowPresentation,
} from "../serverRow.js";
import { applyPingResult } from "../utils.js";
import { cancelServerModQueries, expireVerifiedMods } from "../serverMods.js";

let _resortTimer = null;
let _renderPending = false;
let _renderTimer = null;
let _statsPending = false;
let _statsTimer = null;
let _pingRetryTimer = null;
let inFlightRefreshPromise = null;
let inFlightRefreshKey = null;
let isFetchingServers = false;

const PING_TIMEOUT_MS = 10000;

function updateRefreshProgressIndicator() {
  const indicator = document.getElementById("refreshProgressIndicator");
  if (!indicator) return;
  const isRefreshing = Boolean(
    isFetchingServers || inFlightRefreshPromise || state.bgPing.isRunning,
  );
  indicator.hidden = !isRefreshing;
  if (isRefreshing) {
    indicator.title = "Refreshing server list...";
  }
}

function stopAutoRefreshTimers() {
  if (state.autoRefresh.countdownInterval) {
    clearInterval(state.autoRefresh.countdownInterval);
    state.autoRefresh.countdownInterval = null;
  }
  if (state.autoRefresh.interval) {
    clearInterval(state.autoRefresh.interval);
    state.autoRefresh.interval = null;
  }
}

function clearPendingRenderTimers() {
  if (_renderTimer) {
    clearTimeout(_renderTimer);
    _renderTimer = null;
  }
  _renderPending = false;
  if (_resortTimer) {
    clearTimeout(_resortTimer);
    _resortTimer = null;
  }
  if (_statsTimer) {
    clearTimeout(_statsTimer);
    _statsTimer = null;
  }
  _statsPending = false;
  if (_pingRetryTimer) {
    clearTimeout(_pingRetryTimer);
    _pingRetryTimer = null;
  }
}

function computeRefreshInputKey() {
  const modDir = state.settings?.modDirectory || "";
  const trust = state.settings?.enableTrustScore !== false ? "1" : "0";
  const favs = (state.favorites || state.settings?.favorites || [])
    .map((f) =>
      typeof f === "string"
        ? f
        : `${f?.ip || ""}:${f?.port || ""}:${f?.queryPort || ""}:${f?.name || ""}`,
    )
    .join("|");
  return `${modDir}::${trust}::${favs}`;
}

function rekeyMountedServerDom(oldId, newId) {
  if (!oldId || !newId || oldId === newId) return;
  const rowEl = document.getElementById(`row-${oldId}`);
  if (rowEl) {
    rowEl.id = `row-${newId}`;
    const playerCell = document.getElementById(`player-cell-${oldId}`);
    if (playerCell) playerCell.id = `player-cell-${newId}`;
    const pingCell = document.getElementById(`ping-cell-${oldId}`);
    if (pingCell) pingCell.id = `ping-cell-${newId}`;
    const metaCell = document.getElementById(`meta-cell-${oldId}`);
    if (metaCell) metaCell.id = `meta-cell-${newId}`;
  }
  const detailEl = document.getElementById(`detail-${oldId}`);
  if (detailEl) {
    detailEl.id = `detail-${newId}`;
  }
  const favRowEl = document.getElementById(`fav-row-${oldId}`);
  if (favRowEl) {
    favRowEl.id = `fav-row-${newId}`;
    const favPlayerCell = document.getElementById(`fav-player-cell-${oldId}`);
    if (favPlayerCell) favPlayerCell.id = `fav-player-cell-${newId}`;
    const favPingCell = document.getElementById(`fav-ping-cell-${oldId}`);
    if (favPingCell) favPingCell.id = `fav-ping-cell-${newId}`;
    const favMetaCell = document.getElementById(`fav-meta-cell-${oldId}`);
    if (favMetaCell) favMetaCell.id = `fav-meta-cell-${newId}`;
  }
  const favDetailEl = document.getElementById(`fav-detail-${oldId}`);
  if (favDetailEl) {
    favDetailEl.id = `fav-detail-${newId}`;
  }
  if (state.expandedServerId === oldId) {
    state.expandedServerId = newId;
  }
  if (state.hoveredRowId === oldId) {
    state.hoveredRowId = newId;
  }
}

function liveMeasurements(server, newServer = null, expiredMods = false) {
  if (!Number.isFinite(server.realPing) || server.realPing < 0 || server.failedPing) return {};
  const preserved = {
    realPing: server.realPing,
    ping: server.ping,
    failedPing: false,
    status: server.status,
    players: server.players,
    maxPlayers: server.maxPlayers,
    reportedPlayers: server.reportedPlayers ?? null,
    reportedCapacity: server.reportedCapacity ?? null,
    thirdPerson: server.thirdPerson,
    password: Boolean(server.password),
  };
  if (!expiredMods && !newServer?.hasQueriedMods) preserved.modded = server.modded;
  if (
    server.name &&
    server.name !== "Unknown Server" &&
    (!newServer?.name ||
      newServer.name === "Unknown Server" ||
      newServer.isFavoritePlaceholder)
  ) {
    preserved.name = server.name;
  }
  if (server.map && !newServer?.map) {
    preserved.map = server.map;
  }
  if (server.time && !newServer?.time) {
    preserved.time = server.time;
  }
  if (server.queryPort && !newServer?.queryPort) {
    preserved.queryPort = server.queryPort;
  }
  return preserved;
}

export async function refreshExpandedServerMods() {
  if (state.expandedServerId) {
    await refreshLocalModsCache();
    document.dispatchEvent(new CustomEvent("dzlinux:render-servers"));
  }
}

// A full render already knows the filtered count. Between renders, collect it
// alongside population totals without allocating temporary server arrays.
function updateStats(filteredCount) {
  const countMatches = filteredCount === undefined;
  let matches = filteredCount ?? 0;
  let online = 0;
  let players = 0;
  for (const server of state.allServers) {
    if (server.realPing !== undefined && server.realPing !== -1 && !server.failedPing) {
      online++;
      players += server.players || 0;
    }
    if (countMatches && serverPassesFilters(server)) matches++;
  }
  const totalEl = document.getElementById("statTotalServers");
  if (totalEl) totalEl.textContent = online;
  const playersEl = document.getElementById("statTotalPlayers");
  if (playersEl) playersEl.textContent = players;
  const filteredEl = document.getElementById("statFilteredServers");
  if (filteredEl) filteredEl.textContent = matches;
  return matches;
}

export function updateStatsBar(filtered) {
  updateStats(filtered.length);
}

export function updateFooterTimestamp() {
  const now = new Date();
  const timeStr = now.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const el = document.getElementById("footerLastRefresh");
  if (el) el.textContent = `Last refresh: ${timeStr}`;
}

export function setFooterStatus(online) {
  const dot = document.getElementById("footerStatusDot");
  const text = document.getElementById("footerStatusText");
  const banner = document.getElementById("connectionBanner");
  if (dot)
    dot.style.background = online ? "var(--accent-green)" : "var(--accent-red)";
  if (text) text.textContent = online ? "Connected" : "Offline";
  if (banner) banner.style.display = online ? "none" : "flex";
}

export function startCountdown() {
  stopAutoRefreshTimers();

  const badge = document.getElementById("countdownBadge");

  const isEnabled =
    state.settings?.autoRefreshEnabled === "false"
      ? false
      : Boolean(state.settings?.autoRefreshEnabled);
  if (!isEnabled) {
    if (badge) {
      badge.textContent = "Manual";
      badge.title = "Auto-refresh disabled";
    }
    return;
  }

  const refreshSeconds = parseInt(state.settings?.autoRefreshTime) || 360;
  state.autoRefresh.seconds = refreshSeconds;

  if (badge) {
    badge.textContent = `${state.autoRefresh.seconds}s`;
    badge.title = "Auto-refresh countdown";
  }

  state.autoRefresh.countdownInterval = setInterval(() => {
    state.autoRefresh.seconds--;
    if (badge) badge.textContent = `${state.autoRefresh.seconds}s`;
    if (state.autoRefresh.seconds <= 0) {
      clearInterval(state.autoRefresh.countdownInterval);
      state.autoRefresh.countdownInterval = null;
    }
  }, 1000);

  state.autoRefresh.interval = setInterval(() => {
    refreshServers(true);
  }, refreshSeconds * 1000);
}

export function scheduleRenderServers() {
  if (_renderPending) return;
  _renderPending = true;
  const scheduledGeneration = state.bgPing.generation;
  _renderTimer = setTimeout(() => {
    _renderTimer = null;
    _renderPending = false;
    if (scheduledGeneration !== state.bgPing.generation) return;
    document.dispatchEvent(new CustomEvent("dzlinux:render-servers"));
  }, 200);
}

export function updateStatsInline() {
  if (_statsPending) return;
  _statsPending = true;
  if (_statsTimer) clearTimeout(_statsTimer);
  const scheduledGeneration = state.bgPing.generation;
  _statsTimer = setTimeout(() => {
    _statsTimer = null;
    _statsPending = false;
    if (scheduledGeneration !== state.bgPing.generation) return;
    updateStatsInlineSync();
  }, 200);
}

// The browser body contains server rows and at most one expanded detail.
// Use the live row count rather than searching every cell on every ping.
function visibleServerCount(tbody) {
  let count = tbody.rows.length;
  if (state.expandedServerId && document.getElementById(`detail-${state.expandedServerId}`)?.parentNode === tbody) {
    count--;
  }
  for (let row = tbody.firstElementChild; row?.classList.contains("skeleton-row"); row = row.nextElementSibling) {
    count--;
  }
  return count;
}

export function updateStatsInlineSync() {
  const filteredCount = updateStats();
  const totalPages = Math.ceil(filteredCount / state.pagination.size) || 1;
  const tbody = document.getElementById("serverListBody");
  const visibleRows = tbody ? visibleServerCount(tbody) : 0;
  const startIdx = (state.pagination.page - 1) * state.pagination.size;
  const endIdx = Math.min(startIdx + visibleRows, filteredCount);
  const paginationInfo = document.getElementById("paginationInfo");
  if (paginationInfo) {
    paginationInfo.textContent =
      `Showing ${filteredCount ? startIdx + 1 : 0} - ${endIdx} of ${filteredCount} servers (Page ${state.pagination.page}/${totalPages})`;
  }
  const nextBtn = document.getElementById("nextPageBtn");
  if (nextBtn) {
    nextBtn.disabled = state.pagination.page >= totalPages;
  }
}

export function insertServerRow(server) {
  const tbody = document.getElementById("serverListBody");
  if (!tbody || visibleServerCount(tbody) >= state.pagination.size) return;
  if (document.getElementById(`row-${server.id}`) || !serverPassesFilters(server)) return;
  const tr = buildServerRow(server);
  if (tr && typeof tr === "object" && "nodeType" in tr) {
    tbody.appendChild(tr);
  }
  updateStatsInline();
}

async function asyncPool(queue, iteratorFn, concurrency, shouldAbortFn) {
  // Each worker takes the next queued server as soon as its own ping settles.
  // Racing the entire pool per reply attached more handlers to every slow ping.
  let next = 0;
  async function worker() {
    while (next < queue.length && !shouldAbortFn()) {
      await iteratorFn(queue[next++]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
}

function scheduleResort(generation) {
  if (_resortTimer) return;
  _resortTimer = setTimeout(() => {
    _resortTimer = null;
    if (generation === state.bgPing.generation && state.expandedServerId === null) {
      document.dispatchEvent(new CustomEvent("dzlinux:render-servers"));
    }
  }, 400);
}

export async function startBackgroundPinging() {
  if (state.bgPing.isRunning) return;
  state.bgPing.isRunning = true;
  updateRefreshProgressIndicator();
  const myGeneration = state.bgPing.generation;
  const seen = new Set();
  const favorites = [];
  const priorityQueue = [];
  const secondaryQueue = [];
  for (const s of state.allServers) {
    if (s.realPing === undefined || s._needsRefreshPing) {
      const key = s._favKey || favoriteKey(s.ip, s.port);
      if (!seen.has(key)) {
        seen.add(key);
        // Favorites sort first, but a saved address may be last in the directory.
        if (!state.flags.hideFavorites && state.favoritesSet.has(key)) {
          favorites.push(s);
        } else if (
          s._needsRefreshPing &&
          Number.isFinite(s.realPing) &&
          s.realPing >= 0 &&
          !s.failedPing
        ) {
          priorityQueue.push(s);
        } else {
          secondaryQueue.push(s);
        }
      }
    }
  }
  const queue = favorites.concat(priorityQueue, secondaryQueue);

  await asyncPool(
    queue,
    async (server) => {
      if (myGeneration !== state.bgPing.generation || server._removed) return;
      if (server.realPing !== undefined && !server._needsRefreshPing) return;

      server.isPinging = true;
      let statusObj = null;
      const requestId = `${myGeneration}:${state.bgPing.nextRequestId++}`;
      let timeoutId = null;
      try {
        statusObj = await Promise.race([
          window.api.servers.ping(server.ip, server.port, server.queryPort, requestId),
          new Promise((_, reject) => {
            timeoutId = setTimeout(() => {
              window.api.servers.cancelPingRequest?.(requestId);
              reject(new Error("TIMEOUT"));
            }, PING_TIMEOUT_MS);
          }),
        ]);
      } catch {
        statusObj = null;
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }

      if (myGeneration !== state.bgPing.generation || server._removed) {
        server.isPinging = false;
        return;
      }
      server.isPinging = false;
      const isFirstPing = server.realPing === undefined;

      applyPingResult(server, statusObj);

      // A first timeout in hosted mode was never visible or counted.
      if (isFirstPing && state.hostedListAvailable && server.failedPing) return;
      updateStatsInline();
      scheduleResort(myGeneration);
      if (!serverPassesFilters(server)) return;

      const rowEl = document.getElementById(`row-${server.id}`);
      const favRowEl = document.getElementById(`fav-row-${server.id}`);
      if (rowEl) updateServerRowPresentation(rowEl, server, false);
      if (favRowEl) updateServerRowPresentation(favRowEl, server, true);
      if (isFirstPing) state.totalPingedCount = (state.totalPingedCount || 0) + 1;
      if (!rowEl) insertServerRow(server);
    },
    state.settings?.queryConcurrency || 150,
    () => myGeneration !== state.bgPing.generation
  );

  // An older pool must not reset the running flag for a newer refresh.
  if (myGeneration !== state.bgPing.generation) return;
  state.bgPing.isRunning = false;
  updateRefreshProgressIndicator();

  const tbody = document.getElementById("serverListBody");
  const shouldRerender =
    state.sort.column === "ping" || Boolean(tbody && tbody.childElementCount === 0);
  if (shouldRerender) {
    document.dispatchEvent(new CustomEvent("dzlinux:render-servers"));
  }

  const stillUnpinged = state.allServers.some(
    (s) => s.realPing === undefined || s._needsRefreshPing
  );
  if (stillUnpinged) {
    if (_pingRetryTimer) clearTimeout(_pingRetryTimer);
    _pingRetryTimer = setTimeout(() => {
      _pingRetryTimer = null;
      if (state.bgPing.generation !== myGeneration) return;
      if (state.sort.column === "ping") {
        document.dispatchEvent(new CustomEvent("dzlinux:render-servers"));
      }
      startBackgroundPinging().catch((e) =>
        console.error("Background ping retry error:", e),
      );
    }, 15000);
  }
}

export function refreshServers(isBackground = false) {
  stopAutoRefreshTimers();

  const inputKey = computeRefreshInputKey();
  const refreshBtn = document.getElementById("refreshServersBtn");
  if (refreshBtn && !isBackground) {
    refreshBtn.disabled = true;
    refreshBtn.setAttribute("aria-busy", "true");
  }

  if (inFlightRefreshPromise && inFlightRefreshKey === inputKey) {
    if (!isBackground && state.allServers.length === 0) {
      const tbody = document.getElementById("serverListBody");
      if (tbody) {
        tbody.innerHTML = `
          <tr class="skeleton-row"><td colspan="9"><div class="skeleton-bar" style="width: 60%"></div></td></tr>
          <tr class="skeleton-row"><td colspan="9"><div class="skeleton-bar" style="width: 45%"></div></td></tr>
          <tr class="skeleton-row"><td colspan="9"><div class="skeleton-bar" style="width: 70%"></div></td></tr>
        `;
      }
    }
    return inFlightRefreshPromise;
  }

  cancelServerModQueries();
  clearPendingRenderTimers();
  const previousGeneration = state.bgPing.generation;
  state.bgPing.generation++;
  const myGeneration = state.bgPing.generation;
  if (previousGeneration > 0) {
    window.api?.servers?.cancelPingGeneration?.(previousGeneration);
  }

  state.bgPing.queue = [];
  state.bgPing.isRunning = false;
  isFetchingServers = true;
  updateRefreshProgressIndicator();
  for (const existing of state.allServers) {
    if (existing && typeof existing === "object") {
      existing._needsRefreshPing = true;
    }
  }

  if (!isBackground && state.allServers.length === 0) {
    const tbody = document.getElementById("serverListBody");
    if (tbody) {
      tbody.innerHTML = `
        <tr class="skeleton-row"><td colspan="9"><div class="skeleton-bar" style="width: 60%"></div></td></tr>
        <tr class="skeleton-row"><td colspan="9"><div class="skeleton-bar" style="width: 45%"></div></td></tr>
        <tr class="skeleton-row"><td colspan="9"><div class="skeleton-bar" style="width: 70%"></div></td></tr>
      `;
    }
  }

  inFlightRefreshKey = inputKey;
  let displayedMods = state.localModsSet;
  let displayedSnapshot = state.modScanSnapshot;
  const renderDirectory = () => {
    displayedMods = state.localModsSet;
    displayedSnapshot = state.modScanSnapshot;
    document.dispatchEvent(new CustomEvent("dzlinux:render-servers"));
  };
  const runPromise = Promise.resolve().then(async () => {
    try {
      const { servers: finalServers, hostedAvailable } = await window.api.servers.fetch(myGeneration);
      if (myGeneration !== state.bgPing.generation) return;
      const availabilityChanged = state.hostedListAvailable !== hostedAvailable;
      state.hostedListAvailable = hostedAvailable;
      if (!hostedAvailable && state.allServers.length > 0) {
        setFooterStatus(false);
        if (availabilityChanged) {
          markServerDataChanged();
          renderDirectory();
        }
        void startBackgroundPinging().catch((error) => console.error("Server ping sweep failed:", error));
        return;
      }

      const previousByAddress = new Map();
      for (const existing of state.allServers) {
        if (!existing || !existing.ip) continue;
        const key = existing._favKey || favoriteKey(existing.ip, existing.port);
        if (!previousByAddress.has(key)) {
          previousByAddress.set(key, existing);
        }
      }

      if (Array.isArray(finalServers) && finalServers.length > 0) {
        const nextServers = [];
        const nextMap = new Map();
        const now = Date.now();

        finalServers.forEach((newServer) => {
          if (!newServer || !newServer.ip) return;
          expireVerifiedMods(newServer, now);
          const key =
            favoriteKey(newServer.ip, newServer.port) ||
            `${newServer.ip}:${newServer.port}`;
          const target = nextMap.get(key);
          if (target) {
            if (newServer.isFavoritePlaceholder && !target.isFavoritePlaceholder) return;
            const expiredMods = expireVerifiedMods(target, now);
            const measurements = liveMeasurements(target, newServer, expiredMods);
            const targetVerifiedAt = Number(target.modsVerifiedAt) || 0;
            const newVerifiedAt = Number(newServer.modsVerifiedAt) || 0;
            const preservedTargetMods =
              target.hasQueriedMods && !target.modQueryFailed && targetVerifiedAt > newVerifiedAt
                ? {
                    mods: Array.isArray(target.mods) ? target.mods : [],
                    modded: Boolean(target.modded),
                    hasQueriedMods: true,
                    modQueryFailed: false,
                    modsVerifiedAt: targetVerifiedAt,
                  }
                : {};
            Object.assign(target, newServer, measurements, preservedTargetMods, {
              originalIndex: target.originalIndex,
              isFavoritePlaceholder: Boolean(newServer.isFavoritePlaceholder),
              _removed: false,
            });
            return;
          }

          if (previousByAddress.has(key)) {
            const model = previousByAddress.get(key);
            previousByAddress.delete(key);
            const previousId = model.id;
            const expiredMods = expireVerifiedMods(model, now);
            const measurements = liveMeasurements(model, newServer, expiredMods);
            const modelVerifiedAt = Number(model.modsVerifiedAt) || 0;
            const newVerifiedAt = Number(newServer.modsVerifiedAt) || 0;
            const keepNewerVerified =
              model.hasQueriedMods && !model.modQueryFailed && modelVerifiedAt > newVerifiedAt;
            const preservedMods = keepNewerVerified
              ? {
                  mods: Array.isArray(model.mods) ? model.mods : [],
                  modded: Boolean(model.modded),
                  hasQueriedMods: true,
                  modQueryFailed: false,
                  modsVerifiedAt: modelVerifiedAt,
                }
              : !newServer.hasQueriedMods && ((model.hasQueriedMods && !model.modQueryFailed) ||
                  (Array.isArray(model.mods) && model.mods.length > 0)) &&
                (!newServer.mods || newServer.mods.length === 0)
                ? {
                    mods: Array.isArray(model.mods) ? model.mods : [],
                    hasQueriedMods: Boolean(model.hasQueriedMods),
                    modQueryFailed: false,
                    ...(model.modsVerifiedAt !== undefined && { modsVerifiedAt: model.modsVerifiedAt }),
                    modded:
                      Array.isArray(model.mods) && model.mods.length > 0
                        ? true
                        : Boolean(
                            measurements.modded !== undefined
                              ? measurements.modded
                              : model.modded,
                          ),
                  }
                : {};

            if (newServer.verifiedCommunity === undefined) {
              delete model.verifiedCommunity;
            }
            if (newServer.monetized === undefined) {
              delete model.monetized;
            }

            const resetPingState =
              measurements.realPing === undefined
                ? {
                    realPing: newServer.realPing,
                    failedPing: Boolean(newServer.failedPing),
                  }
                : {};
            const needsRefreshPing =
              newServer.realPing !== undefined
                ? false
                : Boolean(model._needsRefreshPing);

            Object.assign(
              model,
              newServer,
              resetPingState,
              measurements,
              preservedMods,
              {
                originalIndex: nextServers.length,
                isFavoritePlaceholder: Boolean(newServer.isFavoritePlaceholder),
                _favKey: key,
                _needsRefreshPing: needsRefreshPing,
                _removed: false,
              },
            );
            if (previousId && model.id && previousId !== model.id) {
              rekeyMountedServerDom(previousId, model.id);
            }
            nextMap.set(key, model);
            nextServers.push(model);
          } else {
            const model = {
              ...newServer,
              isFavoritePlaceholder: Boolean(newServer.isFavoritePlaceholder),
              originalIndex: nextServers.length,
              _favKey: key,
              _needsRefreshPing: false,
              _removed: false,
            };
            nextMap.set(key, model);
            nextServers.push(model);
          }
        });

        for (const staleModel of previousByAddress.values()) {
          staleModel._removed = true;
        }

        state.allServers = nextServers;
        state.serversByKey = nextMap;
        state.totalPingedCount = state.allServers.filter(
          (s) => s.realPing !== undefined
        ).length;
        if (
          state.expandedServerId &&
          !state.allServers.some((s) => s.id === state.expandedServerId)
        ) {
          state.expandedServerId = null;
        }
        markServerDataChanged();
        renderDirectory();
        if (!state.bgPing.isRunning) {
          startBackgroundPinging().catch((e) =>
            console.error("Background ping error:", e),
          );
        }
      } else if (Array.isArray(finalServers)) {
        for (const staleModel of previousByAddress.values()) {
          staleModel._removed = true;
        }
        state.allServers = [];
        state.serversByKey?.clear();
        state.totalPingedCount = 0;
        state.expandedServerId = null;
        markServerDataChanged();
        renderDirectory();
      }
      setFooterStatus(hostedAvailable);
      if (hostedAvailable) updateFooterTimestamp();
    } catch (e) {
      if (myGeneration !== state.bgPing.generation) return;
      console.error("Failed to refresh servers", e);
      const availabilityChanged = state.hostedListAvailable !== false;
      state.hostedListAvailable = false;
      setFooterStatus(false);
      if (availabilityChanged && state.allServers.length > 0) {
        markServerDataChanged();
        renderDirectory();
      }
    } finally {
      if (inFlightRefreshPromise === runPromise) {
        inFlightRefreshPromise = null;
        inFlightRefreshKey = null;
      }
      if (myGeneration === state.bgPing.generation) {
        isFetchingServers = false;
        const btn = document.getElementById("refreshServersBtn");
        if (btn) {
          btn.disabled = false;
          btn.removeAttribute("aria-busy");
        }
        updateRefreshProgressIndicator();
        startCountdown();
      }
    }
  });

  inFlightRefreshPromise = runPromise;
  // Either result may arrive first. The directory renders immediately, and a
  // later scan repaints only when it changes the badges already on screen.
  void Promise.all([runPromise, refreshLocalModsCache()]).then(([, snapshot]) => {
    if (!snapshot || myGeneration !== state.bgPing.generation || !state.allServers.length) return;
    const installed = state.localModsSet;
    const changed = displayedMods.size !== installed.size ||
      [...installed].some(id => !displayedMods.has(id));
    if (changed || (state.expandedServerId && displayedSnapshot !== snapshot)) renderDirectory();
  }).catch(error => console.error("Could not refresh installed mods:", error));
  return runPromise;
}

document.addEventListener("dzlinux:update-stats", () => {
  updateStatsInlineSync();
});
