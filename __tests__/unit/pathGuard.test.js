const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs/promises");

let mockHome;
let tempDir;

let pathGuard;
let settingsManager;

beforeEach(async () => {
  jest.resetModules();
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "dzlinux-pathguard-test-"));
  mockHome = path.join(tempDir, "home");
  await fs.mkdir(mockHome);

  jest.doMock(
    "electron",
    () => {
      return {
        app: {
          getPath: jest.fn((name) => name === "home" ? mockHome : tempDir),
        },
      };
    },
    { virtual: true },
  );

  jest.doMock("../../src/main/settings", () => ({
    loadSettingsAsync: jest.fn(() => Promise.resolve({ modDirectory: "" })),
  }));
  jest.doMock("../../src/main/steamPaths", () => ({
    getSteamLibraryPathsAsync: jest.fn(() => Promise.resolve([])),
  }));

  pathGuard = require("../../src/main/ipc/pathGuard");
  settingsManager = require("../../src/main/settings");
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
  jest.resetModules();
  jest.unmock("electron");
  jest.unmock("../../src/main/settings");
  jest.unmock("../../src/main/steamPaths");
});

describe("pathGuard", () => {
  describe("getAllowedPathPrefixes", () => {
    test("returns an array of allowed Steam and system path prefixes without bare home", () => {
      const prefixes = pathGuard.getAllowedPathPrefixes();
      expect(Array.isArray(prefixes)).toBe(true);
      expect(prefixes.length).toBeGreaterThanOrEqual(4);

      // Should include Steam paths under mockHome
      expect(prefixes).toContain(path.join(mockHome, ".steam"));
      expect(prefixes).toContain(
        path.join(mockHome, ".local", "share", "Steam"),
      );
      expect(prefixes).toContain(
        path.join(mockHome, ".var", "app", "com.valvesoftware.Steam"),
      );

      // Should include system directories
      expect(prefixes).toContain("/usr");
      expect(prefixes).toContain("/opt");
      expect(prefixes).toContain("/snap");

      // Should NOT allow arbitrary files under bare home (e.g. ~/.ssh)
      expect(prefixes).not.toContain(mockHome);
    });
  });

  describe("resolveAllowedPath", () => {
    test.each([".steam/steam/steamapps", ".local/share/Steam/steamapps"])(
      "allows an existing directory under %s",
      async (relative) => {
        const target = path.join(mockHome, relative);
        await fs.mkdir(target, { recursive: true });
        expect(await pathGuard.resolveAllowedPath(target)).toBe(await fs.realpath(target));
      },
    );

    test("rejects sensitive or unrelated paths under bare home directory", async () => {
      const sshDir = path.join(mockHome, ".ssh");
      await fs.mkdir(sshDir, { recursive: true });
      expect(await pathGuard.resolveAllowedPath(sshDir)).toBeNull();
    });

    test("rejects root or system paths configured as modDirectory", async () => {
      settingsManager.loadSettingsAsync.mockResolvedValue({ modDirectory: "/" });
      expect(await pathGuard.resolveAllowedPath("/etc/passwd")).toBeNull();
    });

    test.each([null, undefined, 42, {}, [], ""])("rejects invalid path %p", async (input) => {
      expect(await pathGuard.resolveAllowedPath(input)).toBeNull();
    });

    test("rejects missing paths", async () => {
      expect(await pathGuard.resolveAllowedPath(path.join(mockHome, ".steam", "missing"))).toBeNull();
    });

    test("uses the canonical target when resolving dot segments", async () => {
      const target = path.join(mockHome, ".steam", "steam");
      await fs.mkdir(target, { recursive: true });
      expect(await pathGuard.resolveAllowedPath(`${mockHome}/.steam/steam/../steam`)).toBe(await fs.realpath(target));
    });

    test("requires a full path segment match for a sibling directory", async () => {
      const sibling = path.join(mockHome, ".steam-other");
      await fs.mkdir(sibling, { recursive: true });
      expect(await pathGuard.resolveAllowedPath(sibling)).toBeNull();
    });

    test("authorizes the symlink target using the configured roots", async () => {
      const otherLibrary = path.join(tempDir, "other-library");
      const link = path.join(mockHome, "workshop");
      await fs.mkdir(otherLibrary);
      await fs.symlink(otherLibrary, link, "dir");

      expect(await pathGuard.resolveAllowedPath(link)).toBeNull();
      settingsManager.loadSettingsAsync.mockResolvedValue({ modDirectory: link });
      expect(await pathGuard.resolveAllowedPath(link)).toBe(await fs.realpath(otherLibrary));
    });

    test("still validates Steam paths when settings fail to load", async () => {
      const steamDir = path.join(mockHome, ".steam");
      await fs.mkdir(steamDir, { recursive: true });
      settingsManager.loadSettingsAsync.mockRejectedValueOnce(new Error("Corrupted settings"));
      expect(await pathGuard.resolveAllowedPath(steamDir)).toBe(await fs.realpath(steamDir));
    });
  });
});
