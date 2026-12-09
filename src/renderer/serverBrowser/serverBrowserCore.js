import { favoriteKey } from "../favoriteIdentity.js";
import { state } from "../state.js";
import { MAP_NORMALIZE, EU_COUNTRIES } from "../utils.js";

// Evaluates if a server satisfies all active filter configurations.
// The optional excludeCountryFilter flag allows other components (like dropdown population)
// to query server feasibility without considering current country filter state.
export function serverPassesFilters(server, excludeCountryFilter = false) {
  if (state.hostedListAvailable && (server.realPing === undefined || server.failedPing || server.realPing === -1)) return false;

  const term = state.filters.nameLower;
  if (term) {
    // Match against the full ip:port too, so a pasted address finds the
    // server; the query port is included because some listings show it.
    const ip = server.ip.toLowerCase();
    const matchesName =
      server.name.toLowerCase().includes(term) ||
      ip.includes(term) ||
      (server.port && server.port.toString().includes(term)) ||
      (server.port && `${ip}:${server.port}`.includes(term)) ||
      (server.queryPort && `${ip}:${server.queryPort}`.includes(term));
    if (!matchesName) return false;
  }

  if (state.filters.perspective === "1pp" && server.thirdPerson) return false;
  if (state.filters.perspective === "3pp" && !server.thirdPerson) return false;

  if (state.filters.category === "vanilla" && server.modded) return false;
  if (state.filters.category === "modded" && !server.modded) return false;

  if (state.filters.maps.size > 0) {
    if (!server.map) return false;
    const normalizedMap = MAP_NORMALIZE[server.map.toLowerCase()];
    const topMaps = ["chernarus", "livonia", "namalsk", "sakhal", "deerisle"];
    const matches = normalizedMap && state.filters.maps.has(normalizedMap);
    const isOther =
      state.filters.maps.has("other") &&
      (!normalizedMap || !topMaps.includes(normalizedMap));
    if (!matches && !isOther) return false;
  }

  if (state.flags.favoritesOnly || state.flags.hideFavorites) {
    const key = server._favKey || (server._favKey = favoriteKey(server.ip, server.port));
    const isFav = state.favoritesSet.has(key);
    if (state.flags.favoritesOnly && !isFav) return false;
    if (state.flags.hideFavorites && isFav) return false;
  }

  if (state.flags.hideEmpty && server.players === 0) return false;
  if (state.flags.hideFull && server.maxPlayers > 0 && server.players >= server.maxPlayers) return false;
  if (state.flags.hideLocked && server.password) return false;

  if (state.flags.historyOnly) {
    const key = server._favKey || (server._favKey = favoriteKey(server.ip, server.port));
    const inHistory = state.historySet.has(key);
    if (!inHistory) return false;
  }

  // Match server country against selected country filters
  if (!excludeCountryFilter && state.filters.countries.size > 0) {
    if (!server.country) return false;
    const serverCountry = server.country.toUpperCase();
    let matched = false;
    for (const code of state.filters.countries) {
      if (code === "EU_EX_RU") {
        // Virtual code matching European countries except Russia
        if (EU_COUNTRIES.has(serverCountry)) {
          matched = true;
          break;
        }
      } else if (code === serverCountry) {
        // Direct matching of individual ISO country code
        matched = true;
        break;
      }
    }
    if (!matched) return false;
  }

  return true;
}

export function applyFilters() {
  state.filters.nameLower = state.filters.name.toLowerCase();

  state.pagination.page = 1;
  state.cachedSortOrder = null;
}

export function getCombinedAndFilteredServers() {
  const result = [];

  for (const s of state.allServers) {
    if (serverPassesFilters(s)) {
      result.push(s);
    }
  }

  return result;
}
