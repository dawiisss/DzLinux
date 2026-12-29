import {
  applyFilters,
  serverPassesFilters,
} from "./serverBrowser/serverBrowserCore.js";
import { loadInstalledMods } from "./modManager.js";
import { renderFavoritesManager } from "./favorites.js";
import { renderWatchlist } from "./watchlist.js";
import { loadDiagnostics } from "./diagnostics.js";
import { state, saveFiltersToSettings } from "./state.js";
import { debounce, countryToFlag, EU_COUNTRIES, isValidIpOrHost, isValidPort } from "./utils.js";
import { hideContextMenu, setCurrentContextMenu } from "./contextMenu.js";
import { showToast, trapFocusInModal } from "./feedback.js";
import { connectToServer, cancelPendingConnection } from "./serverBrowser/serverBrowserTable.js";
import { setServerRowExpanded } from "./serverRow.js";

// Set storing currently selected country codes in the filter dropdown

// Dictionary mapping common ISO country codes to readable names for dropdown presentation
const COUNTRY_NAMES = {
  US: "United States",
  DE: "Germany",
  FR: "France",
  GB: "United Kingdom",
  RU: "Russia",
  PL: "Poland",
  CZ: "Czechia",
  CA: "Canada",
  AU: "Australia",
  NL: "Netherlands",
  SE: "Sweden",
  FI: "Finland",
  UA: "Ukraine",
  BR: "Brazil",
  CN: "China",
  JP: "Japan",
  KR: "South Korea",
  SG: "Singapore",
  AT: "Austria",
  BE: "Belgium",
  CH: "Switzerland",
  DK: "Denmark",
  ES: "Spain",
  IE: "Ireland",
  IT: "Italy",
  NO: "Norway",
  PT: "Portugal",
  RO: "Romania",
  NZ: "New Zealand",
  ZA: "South Africa",
  TR: "Turkey",
  HU: "Hungary",
  SK: "Slovakia",
  SI: "Slovenia",
  HR: "Croatia",
  RS: "Serbia",
  BG: "Bulgaria",
  GR: "Greece",
  EE: "Estonia",
  LV: "Latvia",
  LT: "Lithuania",
  CL: "Chile",
  AR: "Argentina",
  MX: "Mexico",
  IN: "India",
  HK: "Hong Kong",
  TW: "Taiwan",
  TH: "Thailand",
  MY: "Malaysia",
  VN: "Vietnam",
  ID: "Indonesia",
  PH: "Philippines",
  IL: "Israel",
  AE: "United Arab Emirates",
  KZ: "Kazakhstan",
};

// --- Modals ---
let directConnectPreviousFocus = null;
let aboutPreviousFocus = null;

export function openDirectConnectModal() {
  const modal = document.getElementById("directConnectModal");
  if (!modal) return;
  directConnectPreviousFocus = document.activeElement;
  modal.style.display = "flex";
  const ipInput = document.getElementById("directIpInput");
  if (ipInput && typeof ipInput.focus === "function") ipInput.focus();
}
export function closeDirectConnectModal() {
  const modal = document.getElementById("directConnectModal");
  if (modal) modal.style.display = "none";
  if (directConnectPreviousFocus && directConnectPreviousFocus.isConnected && typeof directConnectPreviousFocus.focus === "function") {
    directConnectPreviousFocus.focus();
  }
  directConnectPreviousFocus = null;
}

export function openAboutModal() {
  const modal = document.getElementById("aboutModal");
  if (!modal) return;
  aboutPreviousFocus = document.activeElement;
  modal.style.display = "flex";
  const closeBtn = document.getElementById("aboutCloseBtn");
  if (closeBtn && typeof closeBtn.focus === "function") closeBtn.focus();
}
export function closeAboutModal() {
  const modal = document.getElementById("aboutModal");
  if (modal) modal.style.display = "none";
  if (aboutPreviousFocus && aboutPreviousFocus.isConnected && typeof aboutPreviousFocus.focus === "function") {
    aboutPreviousFocus.focus();
  }
  aboutPreviousFocus = null;
}

// --- Tabs & UI Feedback ---
export function countActiveFilters() {
  let count = 0;
  if (state.filters.perspective && state.filters.perspective !== "all") count++;
  if (state.filters.category && state.filters.category !== "all") count++;
  if (state.filters.maps && state.filters.maps.size > 0) count++;
  if (state.filters.countries && state.filters.countries.size > 0) count++;
  if (state.flags.favoritesOnly) count++;
  if (state.flags.hideFavorites) count++;
  if (state.flags.hideEmpty) count++;
  if (state.flags.hideFull) count++;
  if (state.flags.historyOnly) count++;
  if (state.flags.hideLocked) count++;
  return count;
}

export function updateActiveFiltersBadge() {
  const count = countActiveFilters();
  const badge = document.getElementById("activeFiltersBadge");
  const toggleBtn = document.getElementById("toggleFiltersBtn");
  if (badge) {
    badge.textContent = count > 0 ? String(count) : "";
    badge.hidden = count === 0;
  }
  if (toggleBtn) {
    const label = count > 0 ? `Toggle Filter Menu (${count} active)` : "Toggle Filter Menu";
    toggleBtn.setAttribute("aria-label", label);
    toggleBtn.title = label;
  }
}

function updateSearchClearVisibility() {
  const searchInput = document.getElementById("searchInput");
  const clearBtn = document.getElementById("clearSearchBtn");
  if (clearBtn) {
    clearBtn.hidden = !(searchInput && searchInput.value.length > 0);
  }
}

export function toggleFilters() {
  const bar = document.getElementById("filterOptionsBar");
  const toggleBtn = document.getElementById("toggleFiltersBtn");
  if (!bar) return;
  const isNowVisible = bar.style.display === "none";
  bar.style.display = isNowVisible ? "flex" : "none";
  if (toggleBtn) {
    toggleBtn.setAttribute("aria-expanded", String(isNowVisible));
  }
}

export function switchTab(tabId) {
  if (state.expandedServerId !== null) {
    state.expandedServerId = null;
    document.querySelectorAll('[id^="detail-"]').forEach((el) => el.remove());
    document
      .querySelectorAll(".server-row.expanded")
      .forEach((el) => setServerRowExpanded(el, false));
  }

  document
    .querySelectorAll(".tab-content")
    .forEach((el) => el.classList.remove("active"));
  document
    .querySelectorAll("#tabs button, .sidebar-tabs button")
    .forEach((el) => {
      el.classList.remove("active");
      el.removeAttribute("aria-current");
    });

  const targetEl = document.getElementById(tabId);
  if (targetEl) targetEl.classList.add("active");

  const tabBtn = document.getElementById("tab-" + tabId);
  if (tabBtn) {
    tabBtn.classList.add("active");
    tabBtn.setAttribute("aria-current", "page");
  }

  const sidebarTabBtn = document.getElementById("sidebar-tab-" + tabId);
  if (sidebarTabBtn) {
    sidebarTabBtn.classList.add("active");
    sidebarTabBtn.setAttribute("aria-current", "page");
  }

  if (tabId === "browser") {
    import("./serverBrowser.js").then(({ refreshExpandedServerMods }) => {
      if (refreshExpandedServerMods) refreshExpandedServerMods();
    });
  }
  if (tabId === "mods") loadInstalledMods();
  if (tabId === "favorites") renderFavoritesManager();
  if (tabId === "watchlist") renderWatchlist();
  document.dispatchEvent(new CustomEvent("dzlinux:tab-changed", { detail: { tab: tabId } }));
  if (tabId === "diagnostics") loadDiagnostics();
}

export function setPerspFilter(val) {
  state.filters.perspective = val;
  document
    .querySelectorAll('[id^="filter-persp-"]')
    .forEach((btn) => btn.classList.remove("active"));
  document.getElementById("filter-persp-" + val).classList.add("active");
  triggerFiltering();
}

export function setCatFilter(val) {
  state.filters.category = val;
  document
    .querySelectorAll('[id^="filter-cat-"]')
    .forEach((btn) => btn.classList.remove("active"));
  document.getElementById("filter-cat-" + val).classList.add("active");
  triggerFiltering();
}

export function toggleMultiselect(name) {
  const dd = document.getElementById("ms-dropdown-" + name);
  const tr = document.getElementById("ms-trigger-" + name);
  if (dd.style.display === "block") {
    dd.style.display = "none";
    tr.classList.remove("active");
  } else {
    if (dd.parentElement !== document.body) document.body.appendChild(dd);
    const rect = tr.getBoundingClientRect();
    dd.style.position = "fixed";
    dd.style.top = rect.bottom + 4 + "px";
    dd.style.left = rect.left + "px";
    dd.style.display = "block";
    tr.classList.add("active");
  }
}

export function toggleMapOption(val) {
  if (state.filters.maps.has(val)) {
    state.filters.maps.delete(val);
  } else {
    state.filters.maps.add(val);
  }
  updateMapTrigger();
  triggerFiltering();
}

export function updateMapTrigger() {
  const tr = document.getElementById("ms-trigger-map");
  const checkboxes = document.querySelectorAll(
    '#ms-dropdown-map input[type="checkbox"]',
  );
  checkboxes.forEach((cb) => {
    cb.checked = state.filters.maps.has(cb.dataset.map);
  });
  const mapSvg = `<app-icon name="map" style="width: 0.95rem; height: 0.95rem;"></app-icon>`;
  if (state.filters.maps.size === 0) {
    tr.innerHTML = `${mapSvg} All Maps ▾`;
    tr.classList.remove("active");
  } else if (state.filters.maps.size >= checkboxes.length) {
    tr.innerHTML = `${mapSvg} All Maps ▾`;
  } else {
    tr.innerHTML = `${mapSvg} ${state.filters.maps.size} Maps ▾`;
    tr.classList.add("active");
  }
}

export function toggleFavFilter() {
  state.flags.favoritesOnly = !state.flags.favoritesOnly;
  const btn = document.getElementById("filter-fav-only");
  btn.classList.toggle("active", state.flags.favoritesOnly);
  btn.setAttribute("aria-pressed", state.flags.favoritesOnly.toString());

  if (state.flags.favoritesOnly && state.flags.hideFavorites) {
    state.flags.hideFavorites = false;
    const hideBtn = document.getElementById("filter-hide-fav");
    if (hideBtn) {
      hideBtn.classList.remove("active");
      hideBtn.setAttribute("aria-pressed", "false");
    }
  }

  triggerFiltering();
}

export function toggleHideFavFilter() {
  state.flags.hideFavorites = !state.flags.hideFavorites;
  const btn = document.getElementById("filter-hide-fav");
  btn.classList.toggle("active", state.flags.hideFavorites);
  btn.setAttribute("aria-pressed", state.flags.hideFavorites.toString());

  if (state.flags.hideFavorites && state.flags.favoritesOnly) {
    state.flags.favoritesOnly = false;
    const favBtn = document.getElementById("filter-fav-only");
    if (favBtn) {
      favBtn.classList.remove("active");
      favBtn.setAttribute("aria-pressed", "false");
    }
  }

  triggerFiltering();
}

export function toggleHideEmpty() {
  state.flags.hideEmpty = !state.flags.hideEmpty;
  const btn = document.getElementById("filter-hide-empty");
  btn.classList.toggle("active", state.flags.hideEmpty);
  btn.setAttribute("aria-pressed", state.flags.hideEmpty.toString());
  triggerFiltering();
}

export function toggleHideFull() {
  state.flags.hideFull = !state.flags.hideFull;
  const btn = document.getElementById("filter-hide-full");
  btn.classList.toggle("active", state.flags.hideFull);
  btn.setAttribute("aria-pressed", state.flags.hideFull.toString());
  triggerFiltering();
}

export function toggleHistoryFilter() {
  state.flags.historyOnly = !state.flags.historyOnly;
  const btn = document.getElementById("filter-history");
  btn.classList.toggle("active", state.flags.historyOnly);
  btn.setAttribute("aria-pressed", state.flags.historyOnly.toString());
  triggerFiltering();
}



// Toggles selection of a specific country code in the filter Set, then triggers re-filtering
export function toggleCountryOption(val) {
  if (state.filters.countries.has(val)) {
    state.filters.countries.delete(val);
  } else {
    state.filters.countries.add(val);
  }
  updateCountryTrigger();
  triggerFiltering();
}

// Synchronizes the checkboxes states and updates the trigger button text to display
// "All Countries", the chosen region name, or the total count of checked items
export function updateCountryTrigger() {
  const tr = document.getElementById("ms-trigger-country");
  if (!tr) return;

  const checkboxes = document.querySelectorAll(
    '#ms-dropdown-country input[type="checkbox"]',
  );
  checkboxes.forEach((cb) => {
    cb.checked = state.filters.countries.has(cb.dataset.country);
  });

  const globeSvg = `<app-icon name="globe" style="width: 0.95rem; height: 0.95rem;"></app-icon>`;
  if (state.filters.countries.size === 0) {
    tr.innerHTML = `${globeSvg} All Countries ▾`;
    tr.classList.remove("active");
  } else {
    let selectedText = "";
    if (state.filters.countries.has("EU_EX_RU")) {
      selectedText = "Europe (excl. RU)";
    }

    if (state.filters.countries.size === 1 && selectedText) {
      tr.innerHTML = `${globeSvg} ${selectedText} ▾`;
    } else {
      tr.innerHTML = `${globeSvg} ${state.filters.countries.size} Countries ▾`;
    }
    tr.classList.add("active");
  }
}

// Dynamically populates the checkboxes list in the country dropdown menu
// Gather countries from servers passing all active filters except the country filter itself.
// Toggles the entire filter group's visibility and preserves scroll position.
export function populateCountryFilterDropdown(onlyUpdateVisibility = false) {
  const dropdown = document.getElementById("ms-dropdown-country");
  if (!dropdown) return;

  const trigger = document.getElementById("ms-trigger-country");
  const filterGroup = trigger ? trigger.closest(".filter-group") : dropdown.closest(".filter-group");
  if (filterGroup) {
    filterGroup.style.display = "";
  }

  if (onlyUpdateVisibility) return;

  const countries = new Set();
  let hasEuropeServers = false;
  state.allServers.forEach((s) => {
    if (s.country && serverPassesFilters(s, true)) {
      const code = s.country.toUpperCase();
      countries.add(code);
      if (!hasEuropeServers && EU_COUNTRIES.has(code)) {
        hasEuropeServers = true;
      }
    }
  });

  const sortedCountries = Array.from(countries).sort();

  // Save vertical scroll position to avoid resetting user view on update
  const savedScrollTop = dropdown.scrollTop;

  dropdown.replaceChildren();

  if (hasEuropeServers) {
    const euLabel = document.createElement("label");
    euLabel.className = "ms-item";

    const euCheckbox = document.createElement("input");
    euCheckbox.type = "checkbox";
    euCheckbox.dataset.country = "EU_EX_RU";
    euCheckbox.checked = state.filters.countries.has("EU_EX_RU");
    euCheckbox.addEventListener("change", () =>
      toggleCountryOption("EU_EX_RU"),
    );

    euLabel.appendChild(euCheckbox);
    euLabel.appendChild(document.createTextNode(" 🇪🇺 Europe (excl. RU)"));
    dropdown.appendChild(euLabel);
  }

  // Populate individual checkboxes for active countries
  sortedCountries.forEach((code) => {
    const label = document.createElement("label");
    label.className = "ms-item";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.dataset.country = code;
    checkbox.checked = state.filters.countries.has(code);
    checkbox.addEventListener("change", () => toggleCountryOption(code));

    const name = COUNTRY_NAMES[code] || code;
    const flag = countryToFlag(code);

    label.appendChild(checkbox);
    label.appendChild(document.createTextNode(` ${flag} ${name} (${code})`));
    dropdown.appendChild(label);
  });

  updateCountryTrigger();

  // Restore vertical scroll position
  dropdown.scrollTop = savedScrollTop;
}

export function toggleHideLocked() {
  state.flags.hideLocked = !state.flags.hideLocked;
  const btn = document.getElementById("filter-hide-locked");
  btn.classList.toggle("active", state.flags.hideLocked);
  btn.setAttribute("aria-pressed", state.flags.hideLocked.toString());
  triggerFiltering();
}

import { renderServers } from "./serverBrowser/serverBrowserTable.js";

export function triggerFiltering() {
  updateActiveFiltersBadge();
  applyFilters();
  renderServers();
  if (state.settings && state.settings.autoSaveFilters) {
    saveFiltersToSettings().catch((err) => {
      console.error("Failed to automatically save filters:", err);
      showToast("Failed to save filter preferences", "#ff5a5f", "alert");
    });
  }
}

export function syncFiltersUI() {
  const searchInput = document.getElementById("searchInput");
  if (searchInput) {
    searchInput.value = state.filters.name || "";
  }
  updateSearchClearVisibility();

  // Perspective pills
  document
    .querySelectorAll('[id^="filter-persp-"]')
    .forEach((btn) => btn.classList.remove("active"));
  const perspBtn = document.getElementById("filter-persp-" + (state.filters.perspective || "all"));
  if (perspBtn) perspBtn.classList.add("active");

  // Category pills
  document
    .querySelectorAll('[id^="filter-cat-"]')
    .forEach((btn) => btn.classList.remove("active"));
  const catBtn = document.getElementById("filter-cat-" + (state.filters.category || "all"));
  if (catBtn) catBtn.classList.add("active");

  // Maps multiselect trigger & checks
  updateMapTrigger();

  // Countries multiselect trigger & checks
  updateCountryTrigger();

  // Flags active/aria-pressed states
  const flagFavOnly = document.getElementById("filter-fav-only");
  if (flagFavOnly) {
    flagFavOnly.classList.toggle("active", state.flags.favoritesOnly);
    flagFavOnly.setAttribute("aria-pressed", state.flags.favoritesOnly.toString());
  }

  const flagHideFav = document.getElementById("filter-hide-fav");
  if (flagHideFav) {
    flagHideFav.classList.toggle("active", state.flags.hideFavorites);
    flagHideFav.setAttribute("aria-pressed", state.flags.hideFavorites.toString());
  }

  const flagHideEmpty = document.getElementById("filter-hide-empty");
  if (flagHideEmpty) {
    flagHideEmpty.classList.toggle("active", state.flags.hideEmpty);
    flagHideEmpty.setAttribute("aria-pressed", state.flags.hideEmpty.toString());
  }

  const flagHideFull = document.getElementById("filter-hide-full");
  if (flagHideFull) {
    flagHideFull.classList.toggle("active", state.flags.hideFull);
    flagHideFull.setAttribute("aria-pressed", state.flags.hideFull.toString());
  }

  const flagHistory = document.getElementById("filter-history");
  if (flagHistory) {
    flagHistory.classList.toggle("active", state.flags.historyOnly);
    flagHistory.setAttribute("aria-pressed", state.flags.historyOnly.toString());
  }

  const flagHideLocked = document.getElementById("filter-hide-locked");
  if (flagHideLocked) {
    flagHideLocked.classList.toggle("active", state.flags.hideLocked);
    flagHideLocked.setAttribute("aria-pressed", state.flags.hideLocked.toString());
  }

  updateActiveFiltersBadge();
}

export async function resetFilters() {
  state.filters.name = "";
  state.filters.nameLower = "";
  state.filters.perspective = "all";
  state.filters.category = "all";
  state.filters.maps.clear();
  state.filters.countries.clear();

  state.flags.favoritesOnly = false;
  state.flags.hideFavorites = false;
  state.flags.hideEmpty = false;
  state.flags.hideFull = false;
  state.flags.historyOnly = false;
  state.flags.hideLocked = false;

  syncFiltersUI();
  await saveFiltersToSettings();
  triggerFiltering();

  showToast("Filters reset to default", "#2ec4b6", "rotate-ccw");
}

export function toggleFilterMenu() {
  const menuExists = document.getElementById("filter-context-menu");
  if (menuExists) {
    hideContextMenu();
    return;
  }

  hideContextMenu();

  const menu = document.createElement("div");
  menu.id = "filter-context-menu";
  menu.className = "context-menu";

  menu.addEventListener("click", (e) => {
    e.stopPropagation();
  });

  const addMenuItem = (label, iconName, onClick, classNames = "") => {
    const item = document.createElement("div");
    item.className = `context-menu-item ${classNames}`;
    const iconSpan = document.createElement("span");
    iconSpan.innerHTML = `<app-icon name="${iconName}" style="width: 1rem; height: 1rem; vertical-align: middle;"></app-icon>`;
    item.appendChild(iconSpan);
    item.appendChild(document.createTextNode(` ${label}`));
    item.addEventListener("click", async () => {
      try { await onClick(); }
      catch (error) { showToast(error.message, "#ff5a5f", "alert"); }
    });
    menu.appendChild(item);
    return item;
  };

  addMenuItem("Save Current Filters", "save", async () => {
    await saveFiltersToSettings();
    showToast("Filters saved successfully", "#2ec4b6", "save");
    hideContextMenu();
  });

  addMenuItem("Reset to Default", "rotate-ccw", async () => {
    await resetFilters();
    hideContextMenu();
  }, "dropdown-item-danger");

  const divider = document.createElement("div");
  divider.className = "context-menu-divider";
  menu.appendChild(divider);

  const autoSaveItem = document.createElement("label");
  autoSaveItem.className = "context-menu-item";
  autoSaveItem.style.cursor = "pointer";
  autoSaveItem.style.display = "flex";
  autoSaveItem.style.alignItems = "center";
  autoSaveItem.style.gap = "10px";

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.id = "chk-auto-save-filters";
  checkbox.checked = state.settings ? state.settings.autoSaveFilters === true : false;
  checkbox.style.accentColor = "var(--accent)";
  checkbox.style.cursor = "pointer";

  checkbox.addEventListener("change", async () => {
    if (!state.settings) return;
    checkbox.disabled = true;
    try {
      if (checkbox.checked) {
        await saveFiltersToSettings({ enableAutoSave: true });
        showToast("Auto-save enabled and filters saved", "#2ec4b6", "save");
      } else {
        if (await window.api.settings.save({ autoSaveFilters: false }) === false) {
          throw new Error("Could not save auto-save preference");
        }
        state.settings.autoSaveFilters = false;
        showToast("Auto-save disabled", "#ff9f1c", "save");
      }
    } catch (error) {
      checkbox.checked = state.settings.autoSaveFilters === true;
      console.error("Failed to save auto-save preference:", error);
      showToast("Could not save auto-save preference", "#ff5a5f", "alert");
    } finally {
      checkbox.disabled = false;
    }
  });

  autoSaveItem.appendChild(checkbox);
  autoSaveItem.appendChild(document.createTextNode(" Save Automatically"));
  menu.appendChild(autoSaveItem);

  const filterMenuBtn = document.getElementById("filterMenuBtn");
  if (filterMenuBtn) {
    const rect = filterMenuBtn.getBoundingClientRect();
    menu.style.position = "fixed";
    menu.style.top = `${rect.bottom + 6}px`;
    document.body.appendChild(menu);

    const menuRect = menu.getBoundingClientRect();
    let leftPos = rect.right - menuRect.width;
    if (leftPos < 0) leftPos = rect.left;
    menu.style.left = `${leftPos}px`;
  }

  setCurrentContextMenu(menu);
}

// --- Sorting ---
function updateSortHeaders() {
  document.querySelectorAll(".server-table th.sortable").forEach((header) => {
    const active = header.id === `th-${state.sort.column}`;
    const ascending = state.sort.direction === "asc";
    header.classList.toggle("sort-active", active);
    if (active) header.setAttribute("aria-sort", ascending ? "ascending" : "descending");
    else header.removeAttribute("aria-sort");
    const indicator = header.querySelector(".sort-indicator");
    if (indicator) indicator.textContent = active ? (ascending ? "▲" : "▼") : "";
  });
}

export function handleSort(column) {
  if (state.sort.column === column) {
    state.sort.direction = state.sort.direction === "asc" ? "desc" : "asc";
  } else {
    state.sort.column = column;
    state.sort.direction =
      column === "name" || column === "ip" ? "asc" : "desc";
  }
  updateSortHeaders();
  triggerFiltering();
}

// --- Setup ---
export function initUIBehavior() {
  syncFiltersUI();
  // Close multiselect on outside click
  document.addEventListener("click", (e) => {
    if (
      !e.target.closest(".multiselect-dropdown") &&
      !e.target.closest(".multiselect-trigger")
    ) {
      document
        .querySelectorAll(".multiselect-dropdown")
        .forEach((d) => (d.style.display = "none"));
      document
        .querySelectorAll(".multiselect-trigger")
        .forEach((t) => t.classList.remove("active"));
    }
  });

  const searchInput = document.getElementById("searchInput");
  const clearSearchBtn = document.getElementById("clearSearchBtn");
  if (searchInput) {
    const doSearch = debounce(() => {
      state.filters.name = searchInput.value.trim();
      triggerFiltering();
    }, 250);
    searchInput.addEventListener("input", () => {
      updateSearchClearVisibility();
      doSearch();
    });
  }
  if (clearSearchBtn && searchInput) {
    clearSearchBtn.addEventListener("click", () => {
      searchInput.value = "";
      state.filters.name = "";
      updateSearchClearVisibility();
      triggerFiltering();
      searchInput.focus();
    });
  }

  updateSortHeaders();

  // Context-aware global hotkeys: Ctrl+F (focus active tab search) and Ctrl+R (refresh active tab)
  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey) {
      const activeTab = document.querySelector(".tab-content.active")?.id || "browser";
      if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        const tabSearchMap = {
          mods: "modSearchInput",
          favorites: "favoritesSearch",
          history: "historySearchInput",
        };
        const targetSearchId = tabSearchMap[activeTab];
        const targetSearch = targetSearchId ? document.getElementById(targetSearchId) : null;
        if (targetSearch) {
          targetSearch.focus();
          targetSearch.select();
          return;
        }
        if (activeTab !== "browser") {
          switchTab("browser");
        }
        const browserSearch = document.getElementById("searchInput");
        if (browserSearch) {
          browserSearch.focus();
          browserSearch.select();
        }
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        const tabRefreshMap = {
          mods: "refreshModsBtn",
          favorites: "refreshFavPingsBtn",
          watchlist: "refreshWatchlistBtn",
          diagnostics: "btnRunSystemCheck",
        };
        const targetBtnId = tabRefreshMap[activeTab] || "refreshServersBtn";
        const refreshBtn =
          document.getElementById(targetBtnId) ||
          document.getElementById("refreshServersBtn");
        if (refreshBtn) {
          refreshBtn.click();
        }
      }
    }
  });

  // Dynamic Event Listeners
  const winMinBtn = document.getElementById("winMinBtn");
  if (winMinBtn)
    winMinBtn.addEventListener("click", () => window.api.ui.windowMin());

  const winMaxBtn = document.getElementById("winMaxBtn");
  if (winMaxBtn)
    winMaxBtn.addEventListener("click", () => window.api.ui.windowMax());

  const winCloseBtn = document.getElementById("winCloseBtn");
  if (winCloseBtn)
    winCloseBtn.addEventListener("click", () => window.api.ui.windowClose());

  const aboutBtn = document.getElementById("aboutBtn");
  if (aboutBtn) aboutBtn.addEventListener("click", openAboutModal);

  const aboutCloseBtn = document.getElementById("aboutCloseBtn");
  if (aboutCloseBtn) aboutCloseBtn.addEventListener("click", closeAboutModal);

  const openLogFileLink = document.getElementById("openLogFileLink");
  if (openLogFileLink) {
    const openLog = () => {
      window.api.app.openLogFile().catch((err) => {
        console.error("Failed to open log file:", err);
        showToast("Failed to open log file", "#ff5a5f", "alert");
      });
    };
    openLogFileLink.addEventListener("click", openLog);
    openLogFileLink.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openLog();
      }
    });
  }

  document
    .querySelectorAll("#tabs button, .sidebar-tabs button")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        const tabId = btn.id.replace("tab-", "").replace("sidebar-", "");
        switchTab(tabId);
      });
    });

  const directConnectOpenBtn = document.getElementById("directConnectOpenBtn");
  if (directConnectOpenBtn)
    directConnectOpenBtn.addEventListener("click", openDirectConnectModal);

  const directConnectCancelBtn = document.getElementById(
    "directConnectCancelBtn",
  );
  if (directConnectCancelBtn)
    directConnectCancelBtn.addEventListener("click", closeDirectConnectModal);

  const directConnectBtn = document.getElementById("directConnectBtn");
  if (directConnectBtn) {
    directConnectBtn.addEventListener("click", () => {
      const ipInput = document.getElementById("directIpInput");
      const portInput = document.getElementById("directPortInput");
      const ip = ipInput ? ipInput.value.trim() : "";
      const port = portInput ? portInput.value.trim() : "";
      if (!ip || !port) {
        showToast("Please enter both IP and port", "#ff5a5f", "alert");
        return;
      }
      if (!isValidIpOrHost(ip)) {
        showToast("Please enter a valid IP address or domain name", "#ff5a5f", "alert");
        return;
      }
      if (!isValidPort(port)) {
        showToast("Please enter a valid port number (1-65535)", "#ff5a5f", "alert");
        return;
      }
      connectToServer(ip, port);
      closeDirectConnectModal();
    });
  }

  const toggleFiltersBtn = document.getElementById("toggleFiltersBtn");
  if (toggleFiltersBtn)
    toggleFiltersBtn.addEventListener("click", toggleFilters);

  const filterPerspAll = document.getElementById("filter-persp-all");
  if (filterPerspAll)
    filterPerspAll.addEventListener("click", () => setPerspFilter("all"));

  const filterPersp1pp = document.getElementById("filter-persp-1pp");
  if (filterPersp1pp)
    filterPersp1pp.addEventListener("click", () => setPerspFilter("1pp"));

  const filterPersp3pp = document.getElementById("filter-persp-3pp");
  if (filterPersp3pp)
    filterPersp3pp.addEventListener("click", () => setPerspFilter("3pp"));

  const filterCatAll = document.getElementById("filter-cat-all");
  if (filterCatAll)
    filterCatAll.addEventListener("click", () => setCatFilter("all"));

  const filterCatVanilla = document.getElementById("filter-cat-vanilla");
  if (filterCatVanilla)
    filterCatVanilla.addEventListener("click", () => setCatFilter("vanilla"));

  const filterCatModded = document.getElementById("filter-cat-modded");
  if (filterCatModded)
    filterCatModded.addEventListener("click", () => setCatFilter("modded"));

  const msTriggerMap = document.getElementById("ms-trigger-map");
  if (msTriggerMap)
    msTriggerMap.addEventListener("click", () => toggleMultiselect("map"));

  document
    .querySelectorAll("#ms-dropdown-map input[type='checkbox']")
    .forEach((cb) => {
      cb.addEventListener("change", () => {
        const mapName = cb.dataset.map;
        toggleMapOption(mapName);
      });
    });

  const msTriggerCountry = document.getElementById("ms-trigger-country");
  if (msTriggerCountry) {
    msTriggerCountry.addEventListener("click", () => {
      populateCountryFilterDropdown();
      toggleMultiselect("country");
    });
  }

  const filterHideEmpty = document.getElementById("filter-hide-empty");
  if (filterHideEmpty)
    filterHideEmpty.addEventListener("click", toggleHideEmpty);

  const filterHideFull = document.getElementById("filter-hide-full");
  if (filterHideFull) filterHideFull.addEventListener("click", toggleHideFull);

  const filterFavOnly = document.getElementById("filter-fav-only");
  if (filterFavOnly) filterFavOnly.addEventListener("click", toggleFavFilter);

  const filterHideFav = document.getElementById("filter-hide-fav");
  if (filterHideFav) filterHideFav.addEventListener("click", toggleHideFavFilter);

  const filterHistory = document.getElementById("filter-history");
  if (filterHistory)
    filterHistory.addEventListener("click", toggleHistoryFilter);



  const filterHideLocked = document.getElementById("filter-hide-locked");
  if (filterHideLocked)
    filterHideLocked.addEventListener("click", toggleHideLocked);

  const filterMenuBtn = document.getElementById("filterMenuBtn");
  if (filterMenuBtn) {
    filterMenuBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleFilterMenu();
    });
  }

  document.querySelectorAll("th.sortable").forEach((th) => {
    th.addEventListener("click", () => {
      const field = th.id.replace("th-", "");
      handleSort(field);
    });
  });

  document.querySelectorAll(".external-link").forEach((el) => {
    const openLink = () => {
      const url = el.getAttribute("data-url");
      if (url) {
        window.api.ui.openExternal(url).catch((err) => {
          console.error("Failed to open external link:", err);
          showToast("Failed to open external link", "#ff5a5f", "alert");
        });
      }
    };
    el.addEventListener("click", openLink);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openLink();
      }
    });
  });

  // Backdrop click dismissal for custom modals
  const modalBackdropHandlers = [
    ["aboutModal", closeAboutModal],
    ["directConnectModal", closeDirectConnectModal],
    ["modModal", cancelPendingConnection],
    ["updateModal", () => {
      const m = document.getElementById("updateModal");
      if (m) m.style.display = "none";
    }],
    ["crashDiagnosticModal", () => {
      const m = document.getElementById("crashDiagnosticModal");
      if (m) m.style.display = "none";
    }],
  ];
  modalBackdropHandlers.forEach(([id, closeFn]) => {
    const modal = document.getElementById(id);
    if (modal) {
      modal.addEventListener("click", (e) => {
        if (e.target === modal) closeFn();
      });
    }
  });

  // Escape key dismissal and Tab focus trap for custom modals and multiselect dropdowns
  document.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      const openModal = [
        "crashDiagnosticModal",
        "updateModal",
        "aboutModal",
        "directConnectModal",
        "modModal",
      ]
        .map((id) => document.getElementById(id))
        .find((el) => el && el.style.display === "flex");
      if (openModal) {
        trapFocusInModal(openModal, e);
      }
      return;
    }
    if (e.key !== "Escape") return;
    ["map", "country"].forEach((name) => {
      const dd = document.getElementById("ms-dropdown-" + name);
      const tr = document.getElementById("ms-trigger-" + name);
      if (dd && dd.style.display === "block") {
        dd.style.display = "none";
        if (tr) tr.classList.remove("active");
      }
    });
    const aboutModal = document.getElementById("aboutModal");
    if (aboutModal && aboutModal.style.display === "flex") closeAboutModal();
    const directModal = document.getElementById("directConnectModal");
    if (directModal && directModal.style.display === "flex") closeDirectConnectModal();
    const modModal = document.getElementById("modModal");
    if (modModal && modModal.style.display === "flex") cancelPendingConnection();
    const updateModal = document.getElementById("updateModal");
    if (updateModal && updateModal.style.display === "flex") updateModal.style.display = "none";
    const crashModal = document.getElementById("crashDiagnosticModal");
    if (crashModal && crashModal.style.display === "flex") crashModal.style.display = "none";
  });
}

export function applyTabVisibility(settings) {
  const watchlistTab = document.getElementById("tab-watchlist");
  const watchlistSidebarTab = document.getElementById("sidebar-tab-watchlist");
  const showWatchlist = (settings.showWatchlistTab !== false && settings.enableWatchlist !== false) ? "" : "none";
  if (watchlistTab) watchlistTab.style.display = showWatchlist;
  if (watchlistSidebarTab) watchlistSidebarTab.style.display = showWatchlist;

  const diagnosticsTab = document.getElementById("tab-diagnostics");
  const diagnosticsSidebarTab = document.getElementById(
    "sidebar-tab-diagnostics",
  );
  const showDiagnostics = settings.showDiagnosticsTab !== false ? "" : "none";
  if (diagnosticsTab) diagnosticsTab.style.display = showDiagnostics;
  if (diagnosticsSidebarTab)
    diagnosticsSidebarTab.style.display = showDiagnostics;

  const historyTab = document.getElementById("tab-history");
  const historySidebarTab = document.getElementById("sidebar-tab-history");
  const showHistory = settings.showHistoryTab !== false && settings.enableHistory !== false ? "" : "none";
  if (historyTab) historyTab.style.display = showHistory;
  if (historySidebarTab) historySidebarTab.style.display = showHistory;

  const filterHistoryPill = document.getElementById("filter-history");
  const showHistoryPill = settings.enableHistory !== false ? "inline-flex" : "none";
  if (filterHistoryPill) filterHistoryPill.style.display = showHistoryPill;

  if (settings.enableTrustScore === false) {
    document.body.classList.add("trust-score-disabled");
  } else {
    document.body.classList.remove("trust-score-disabled");
  }
}

// Listen for custom events to avoid circular dependencies
document.addEventListener("dzlinux:populate-country-dropdown", (e) => {
  if (e.detail) {
    populateCountryFilterDropdown(!e.detail.isOpen);
  }
});

document.addEventListener("dzlinux:switch-tab", (e) => {
  if (e.detail) {
    switchTab(e.detail.tab);
    if (e.detail.scrollKey) {
      setTimeout(() => {
        const row = document.getElementById(`row-${e.detail.scrollKey}`);
        if (row) row.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 100);
    }
  }
});
