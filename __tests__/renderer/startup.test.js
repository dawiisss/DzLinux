/** @jest-environment jsdom */

const fs = require("node:fs");
const path = require("node:path");

test("the browser can display servers while Steam profile and history are still loading", async () => {
  document.documentElement.innerHTML = fs.readFileSync(path.join(__dirname, "../../src/index.html"), "utf8");
  const subscribe = () => () => {};
  let finishProfile, finishHistory;
  const server = {
    id: "first", ip: "192.0.2.21", port: 2302, name: "First server",
    players: 10, maxPlayers: 60, realPing: 30, hasQueriedMods: true, mods: [],
  };
  window.api = {
    app: { getVersion: async () => "test" },
    settings: { load: async () => ({}) },
    game: { checkGameMode: async () => false, scanProton: async () => [] },
    favorites: {
      getSnapshot: async () => ({ entries: [], groups: [], revision: 0, dataRevision: 0 }),
      onChanged: subscribe, onRefreshProgress: subscribe, cancel: async () => {},
    },
    watchlist: {
      getSnapshot: async () => ({ entries: [], enabled: true, revision: 0, autoJoin: { offer: null } }),
      onChanged: subscribe, onAlert: subscribe, onAutoJoinOffer: subscribe,
      onOpen: subscribe, ready: async () => {},
    },
    servers: { fetch: async () => ({ servers: [server], hostedAvailable: true }) },
    steamworks: { userInfo: () => new Promise(resolve => { finishProfile = resolve; }) },
    history: { get: () => new Promise(resolve => { finishHistory = resolve; }) },
  };

  const errors = jest.spyOn(console, "error");
  try {
    require("../../src/renderer/index.js");
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(errors).not.toHaveBeenCalled();
    expect(document.getElementById("row-first").textContent).toContain(server.name);
    finishProfile({ name: "Test player" });
    finishHistory([]);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(document.getElementById("steamUsername").textContent).toBe("Test player");
    expect(errors).not.toHaveBeenCalled();
  } finally {
    errors.mockRestore();
    window.dispatchEvent(new Event("beforeunload"));
  }
});
