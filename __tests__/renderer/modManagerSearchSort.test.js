/**
 * @jest-environment jsdom
 */

const { state } = require("../../src/renderer/state.js");
const {
  initModManager,
  renderInstalledModsTable,
  setModFilterQuery,
  handleModSort,
  resetModViewState,
} = require("../../src/renderer/modManager.js");

describe("Mod Manager search and column sorting", () => {
  const sampleMods = [
    {
      id: "1559212036",
      name: "CF",
      author: "Jacob_Mango",
      version: "1.0",
      sizeMB: 24,
      lastModified: "2026-01-10T10:00:00Z",
    },
    {
      id: "2116151222",
      name: "DayZ-Expansion-Core",
      author: "ExpansionTeam",
      version: "1.8",
      sizeMB: 1450,
      lastModified: "2026-03-15T12:00:00Z",
    },
    {
      id: "2289456201",
      name: "Namalsk Island",
      author: "Sumrak",
      version: "1.2",
      sizeMB: 3200,
      lastModified: "2026-02-01T08:00:00Z",
    },
  ];

  beforeEach(() => {
    resetModViewState();
    state.localMods = sampleMods.map((m) => ({ ...m }));
    state.localModsSet = new Set(sampleMods.map((m) => m.id));
    document.body.innerHTML = `
      <button id="refreshModsBtn" type="button"></button>
      <button id="checkDepsBtn" type="button"></button>
      <div id="dependencyTreeContainer"></div>
      <span id="totalModsCount">3</span>
      <span id="totalModsSize">4.6 GB</span>
      <input id="modSearchInput" type="text" />
      <button id="clearModSearchBtn" type="button" hidden></button>
      <span id="modsResultCount" hidden></span>
      <table class="server-table mods-table">
        <thead>
          <tr>
            <th></th>
            <th class="mod-sortable sort-active" id="mod-th-name" aria-sort="ascending">
              <button type="button">Name<span class="sort-indicator">▲</span></button>
            </th>
            <th class="mod-sortable" id="mod-th-id">
              <button type="button">ID<span class="sort-indicator"></span></button>
            </th>
            <th class="mod-sortable" id="mod-th-size">
              <button type="button">Size<span class="sort-indicator"></span></button>
            </th>
            <th class="mod-sortable" id="mod-th-modified">
              <button type="button">Modified<span class="sort-indicator"></span></button>
            </th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody id="installedModsListBody"></tbody>
      </table>
    `;
    window.api = {
      mods: {
        openWorkshop: jest.fn().mockResolvedValue(true),
        openFolder: jest.fn().mockResolvedValue(true),
        delete: jest.fn().mockResolvedValue(true),
      },
      deps: { cancelBatch: jest.fn() },
      steamworks: { unsubscribe: jest.fn().mockResolvedValue(true) },
    };
    initModManager();
    renderInstalledModsTable({ status: "complete", stale: false });
  });

  afterEach(() => {
    resetModViewState();
    document.body.innerHTML = "";
  });

  const getRenderedNames = () =>
    Array.from(document.querySelectorAll("#installedModsListBody td[id^='mod-name-cell-']")).map(
      (td) => td.firstElementChild.textContent,
    );

  test("filters mods by name, author, and Workshop ID and shows result count", () => {
    expect(getRenderedNames()).toEqual(["CF", "DayZ-Expansion-Core", "Namalsk Island"]);

    setModFilterQuery("sumrak");
    expect(getRenderedNames()).toEqual(["Namalsk Island"]);
    expect(document.getElementById("modsResultCount").hidden).toBe(false);
    expect(document.getElementById("modsResultCount").textContent).toBe("Showing 1 of 3 mods");
    expect(document.getElementById("clearModSearchBtn").hidden).toBe(false);

    setModFilterQuery("1559212036");
    expect(getRenderedNames()).toEqual(["CF"]);

    document.getElementById("clearModSearchBtn").click();
    expect(getRenderedNames()).toHaveLength(3);
    expect(document.getElementById("modsResultCount").hidden).toBe(true);
    expect(document.getElementById("clearModSearchBtn").hidden).toBe(true);
  });

  test("shows an empty search state with a Clear search button when no mods match", () => {
    setModFilterQuery("nonexistent-mod");
    const tbody = document.getElementById("installedModsListBody");
    expect(tbody.textContent).toContain('No installed mods match "nonexistent-mod"');
    tbody.querySelector("button").click();
    expect(getRenderedNames()).toHaveLength(3);
  });

  test("sorts by size and modified date descending on first click and preserves selections", () => {
    const cfCheckbox = document.querySelector('.mod-select-checkbox[data-mod-id="1559212036"]');
    cfCheckbox.checked = true;

    handleModSort("size");
    expect(getRenderedNames()).toEqual(["Namalsk Island", "DayZ-Expansion-Core", "CF"]);
    expect(document.getElementById("mod-th-size").getAttribute("aria-sort")).toBe("descending");
    expect(
      document.querySelector('.mod-select-checkbox[data-mod-id="1559212036"]').checked,
    ).toBe(true);

    handleModSort("size");
    expect(getRenderedNames()).toEqual(["CF", "DayZ-Expansion-Core", "Namalsk Island"]);
    expect(document.getElementById("mod-th-size").getAttribute("aria-sort")).toBe("ascending");

    handleModSort("modified");
    expect(getRenderedNames()).toEqual(["DayZ-Expansion-Core", "Namalsk Island", "CF"]);
    expect(document.getElementById("mod-th-modified").getAttribute("aria-sort")).toBe("descending");
  });
});
