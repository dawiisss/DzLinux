/** @jest-environment jsdom */

jest.mock("../../src/renderer/feedback.js", () => ({
  showToast: jest.fn(),
  showConfirmModal: jest.fn().mockResolvedValue(true),
  copyToClipboard: jest.fn(),
}));
jest.mock("../../src/renderer/serverBrowser/serverBrowserTable.js", () => ({
  connectToServer: jest.fn(),
}));
jest.mock("../../src/renderer/watchlist/watchlistView.js", () => ({
  createWatchlistView: jest.fn(() => ({ render: jest.fn(), closeMenu: jest.fn(), destroy: jest.fn() })),
  relativeTime: jest.fn(() => "just now"),
}));
jest.mock("../../src/renderer/watchlist/watchlistEditor.js", () => ({
  openWatchEditor: jest.fn(),
}));
jest.mock("../../src/renderer/watchlist/autoJoinController.js", () => ({
  createAutoJoinController: jest.fn(() => ({ update: jest.fn(), offer: jest.fn(), destroy: jest.fn() })),
}));

const { showToast } = require("../../src/renderer/feedback.js");
const { initWatchlist } = require("../../src/renderer/watchlist.js");

test("summarizes a startup batch of watchlist alerts in one clickable toast", async () => {
  document.body.innerHTML = `
    <tbody id="watchlistListBody"></tbody>
    <button id="refreshWatchlistBtn"><span>Refresh</span></button>
    <span id="watchlistMonitoring"></span>
    <span id="watchlistLastCheck"></span>
    <div id="watchlistError"><span></span></div>
    <button id="resumeWatchlistAutoJoin"></button>
    <span id="watchlistAutoJoinStatus"></span>
    <button id="retryWatchlistBtn"></button>
  `;
  let summaryHandler;
  window.api = {
    watchlist: {
      ready: jest.fn().mockResolvedValue(),
      getSnapshot: jest.fn().mockResolvedValue({
        revision: 1,
        entries: [],
        enabled: true,
        polling: true,
        refreshing: false,
        autoJoin: { suspended: false, offer: null },
      }),
      onChanged: jest.fn(() => jest.fn()),
      onAlert: jest.fn(() => jest.fn()),
      onAlertSummary: jest.fn((cb) => {
        summaryHandler = cb;
        return jest.fn();
      }),
      onAutoJoinOffer: jest.fn(() => jest.fn()),
      onOpen: jest.fn(() => jest.fn()),
    },
  };

  await initWatchlist();
  expect(summaryHandler).toEqual(expect.any(Function));

  summaryHandler({
    count: 2,
    watchIds: ["w-1", "w-2"],
    alerts: [
      { watchId: "w-1", server: { ip: "1.2.3.4", name: "Alpha" } },
      { watchId: "w-2", server: { ip: "5.6.7.8", name: "Bravo" } },
    ],
  });

  expect(showToast).toHaveBeenCalledTimes(1);
  expect(showToast).toHaveBeenCalledWith(
    "2 watchlist alerts (Alpha, Bravo) — View Watchlist",
    "var(--accent)",
    "bell",
    expect.any(Function),
  );

  const tabs = [];
  document.addEventListener("dzlinux:switch-tab", (event) => tabs.push(event.detail.tab));
  showToast.mock.calls[0][3]();
  expect(tabs).toEqual(["watchlist"]);
});
