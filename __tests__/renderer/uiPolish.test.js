/**
 * @jest-environment jsdom
 */

jest.mock("../../src/renderer/serverBrowser/serverBrowserCore.js", () => ({
  applyFilters: jest.fn(),
  serverPassesFilters: jest.fn(() => true),
}));

jest.mock("../../src/renderer/serverBrowser/serverBrowserTable.js", () => ({
  renderServers: jest.fn(),
  connectToServer: jest.fn(),
  cancelPendingConnection: jest.fn(),
}));

jest.mock("../../src/renderer/modManager.js", () => ({
  loadInstalledMods: jest.fn(),
}));
jest.mock("../../src/renderer/favorites.js", () => ({
  renderFavoritesManager: jest.fn(),
}));
jest.mock("../../src/renderer/watchlist.js", () => ({
  renderWatchlist: jest.fn(),
}));
jest.mock("../../src/renderer/diagnostics.js", () => ({
  loadDiagnostics: jest.fn(),
}));

const { state } = require("../../src/renderer/state.js");
const { cancelPendingConnection } = require("../../src/renderer/serverBrowser/serverBrowserTable.js");
const {
  countActiveFilters,
  updateActiveFiltersBadge,
  toggleFilters,
  switchTab,
  initUIBehavior,
} = require("../../src/renderer/ui-behavior.js");

describe("UI polish and accessibility behaviors", () => {
  beforeAll(() => {
    document.body.innerHTML = `
      <nav id="sidebar">
        <div class="sidebar-tabs">
          <button id="sidebar-tab-browser" class="active" aria-current="page">Browser</button>
          <button id="sidebar-tab-favorites">Favorites</button>
        </div>
      </nav>
      <div id="tabs">
        <button id="tab-browser" class="active" aria-current="page">Browser</button>
        <button id="tab-favorites">Favorites</button>
      </div>
      <div id="browser" class="tab-content active">
        <input id="searchInput" type="text" />
        <button id="clearSearchBtn" type="button" hidden></button>
        <button id="toggleFiltersBtn" type="button" aria-expanded="true" aria-label="Toggle Filter Menu">
          <span id="activeFiltersBadge" hidden></span>
        </button>
        <button id="refreshServersBtn" type="button"></button>
        <div id="filterOptionsBar" style="display: flex"></div>
        <button id="ms-trigger-map" type="button"></button>
        <button id="ms-trigger-country" type="button"></button>
      </div>
      <div id="favorites" class="tab-content">
        <input id="favoritesSearch" type="search" />
        <button id="refreshFavPingsBtn" type="button"></button>
      </div>
      <div id="modModal" class="modal-overlay" style="display: none">
        <div class="modal-box">
          <button id="modalCancelBtn" type="button">Cancel</button>
          <button id="modalAutoDownloadBtn" type="button">Sync</button>
        </div>
      </div>
      <div id="directConnectModal" class="modal-overlay" style="display: none">
        <div class="modal-box">
          <input id="directIpInput" type="text" />
          <button id="directConnectCancelBtn" type="button">Cancel</button>
        </div>
      </div>
    `;
    initUIBehavior();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    cancelPendingConnection.mockImplementation(() => {
      const modal = document.getElementById("modModal");
      if (modal) modal.style.display = "none";
    });
    state.filters.name = "";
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
    updateActiveFiltersBadge();
  });

  test("active filter badge counts active filters and updates aria-label", () => {
    const badge = document.getElementById("activeFiltersBadge");
    const toggleBtn = document.getElementById("toggleFiltersBtn");
    expect(countActiveFilters()).toBe(0);
    expect(badge.hidden).toBe(true);
    expect(toggleBtn.getAttribute("aria-label")).toBe("Toggle Filter Menu");

    state.filters.perspective = "1pp";
    state.filters.maps.add("chernarusplus");
    state.flags.hideEmpty = true;
    updateActiveFiltersBadge();

    expect(countActiveFilters()).toBe(3);
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe("3");
    expect(toggleBtn.getAttribute("aria-label")).toBe("Toggle Filter Menu (3 active)");
  });

  test("toggleFilters keeps aria-expanded synchronized with filter bar visibility", () => {
    const bar = document.getElementById("filterOptionsBar");
    const toggleBtn = document.getElementById("toggleFiltersBtn");
    bar.style.display = "flex";
    toggleFilters();
    expect(bar.style.display).toBe("none");
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
    toggleFilters();
    expect(bar.style.display).toBe("flex");
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
  });

  test("search clear button appears on input and clears search on click", () => {
    const searchInput = document.getElementById("searchInput");
    const clearBtn = document.getElementById("clearSearchBtn");
    searchInput.value = "namalsk";
    searchInput.dispatchEvent(new Event("input"));
    expect(clearBtn.hidden).toBe(false);

    clearBtn.click();
    expect(searchInput.value).toBe("");
    expect(state.filters.name).toBe("");
    expect(clearBtn.hidden).toBe(true);
    expect(document.activeElement).toBe(searchInput);
  });

  test("switchTab updates aria-current and Ctrl+F / Ctrl+R respect active tab", () => {
    const favRefreshSpy = jest.fn();
    const browserRefreshSpy = jest.fn();
    const favRefreshBtn = document.getElementById("refreshFavPingsBtn");
    const browserRefreshBtn = document.getElementById("refreshServersBtn");
    favRefreshBtn.addEventListener("click", favRefreshSpy);
    browserRefreshBtn.addEventListener("click", browserRefreshSpy);

    switchTab("favorites");
    expect(document.getElementById("tab-favorites").getAttribute("aria-current")).toBe("page");
    expect(document.getElementById("sidebar-tab-favorites").getAttribute("aria-current")).toBe("page");
    expect(document.getElementById("tab-browser").hasAttribute("aria-current")).toBe(false);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, cancelable: true }));
    expect(document.activeElement).toBe(document.getElementById("favoritesSearch"));

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", ctrlKey: true, cancelable: true }));
    expect(favRefreshSpy).toHaveBeenCalledTimes(1);
    expect(browserRefreshSpy).not.toHaveBeenCalled();

    favRefreshBtn.removeEventListener("click", favRefreshSpy);
    browserRefreshBtn.removeEventListener("click", browserRefreshSpy);
  });

  test("modModal dismisses on Escape and backdrop click", () => {
    const modModal = document.getElementById("modModal");
    modModal.style.display = "flex";
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(cancelPendingConnection).toHaveBeenCalledTimes(1);
    expect(modModal.style.display).toBe("none");

    modModal.style.display = "flex";
    modModal.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(cancelPendingConnection).toHaveBeenCalledTimes(2);
    expect(modModal.style.display).toBe("none");
  });
});
