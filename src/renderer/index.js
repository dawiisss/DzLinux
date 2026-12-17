import { state, setFiltersFromSettings } from "./state.js";
import "./components/app-icon.js";
import { initAudio } from "./audio.js";
import { initTheme } from "./theme.js";
import { initSettings } from "./settings.js";
import { initModManager } from "./modManager.js";
import { initFavorites } from "./favorites.js";
import { initWatchlist } from "./watchlist.js";
import { initContextMenu } from "./contextMenu.js";
import { initServerBrowser, refreshServers } from "./serverBrowser.js";
import { initUpdater } from "./updater.js";
import { initCrashDiagnostic } from "./crashDiagnostic.js";
import { initSteamProfile } from "./steamProfile.js";
import { initUIBehavior, applyTabVisibility } from "./ui-behavior.js";
import { initHistoryManager, loadAndRenderHistory } from "./history.js";
import { showToast } from "./feedback.js";

document.addEventListener("DOMContentLoaded", async () => {
  // Version
  let version = "0.0.0";
  try {
    version = await window.api.app.getVersion();
  } catch (e) {
    console.error("Failed to fetch app version:", e);
  }
  document.querySelectorAll(".app-version-text").forEach((el) => {
    el.textContent = `v${version}`;
  });

  // Settings
  let settings = {};
  try {
    settings = (await window.api.settings.load()) || {};
  } catch (e) {
    console.error("Failed to load settings at startup:", e);
    showToast("Failed to load settings; using defaults", "#ff5a5f", "alert");
  }
  state.settings = settings;
  state.pagination.size = settings.serverListPageSize || 50;
  setFiltersFromSettings(settings);
  applyTabVisibility(settings);

  const safeInit = async (name, fn) => {
    try {
      const res = fn();
      if (res instanceof Promise) await res;
    } catch (e) {
      console.error(`Failed to initialize module: ${name}`, e);
    }
  };

  // Initialize all modules
  await safeInit("Audio", initAudio);
  await safeInit("Theme", () => initTheme(settings));
  await safeInit("Settings", initSettings);
  await safeInit("ModManager", initModManager);
  await safeInit("Favorites", initFavorites);
  await safeInit("Watchlist", initWatchlist);
  await safeInit("History", initHistoryManager);
  await safeInit("ContextMenu", initContextMenu);
  await safeInit("ServerBrowser", initServerBrowser);
  await safeInit("Updater", initUpdater);
  await safeInit("CrashDiagnostic", initCrashDiagnostic);
  // Steamworks may take up to its request timeout. The server browser
  // and its controls don't depend on the profile name.
  void safeInit("SteamProfile", initSteamProfile);
  await safeInit("UIBehavior", initUIBehavior);

  // Initial data loads
  const historyLoad = safeInit("HistoryLoad", loadAndRenderHistory);
  if (state.flags.historyOnly) await historyLoad;
  void Promise.resolve()
    .then(() => refreshServers())
    .catch((e) => {
      console.error("Failed to run initial refreshServers:", e);
    });
});
