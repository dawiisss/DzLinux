const fs = require("fs");
const path = require("path");
const os = require("os");

describe("steamPaths", () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dzlinux-steampaths-"));
    jest.resetModules();
    jest.spyOn(os, "homedir").mockReturnValue(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  describe("async steamPaths methods", () => {
    test.each([true, false])("uses the only client with DayZ, even with a stale Workshop (Flatpak %s)", async flatpak => {
      const { getSteamDirCandidates, usesFlatpakSteam } = require("../../src/main/steamPaths");
      const [nativeRoot, , flatpakRoot] = getSteamDirCandidates();
      const owner = flatpak ? flatpakRoot : nativeRoot;
      const other = flatpak ? nativeRoot : flatpakRoot;
      const staleWorkshop = path.join(other, "steamapps", "workshop", "content", "221100");
      const library = path.join(tmpDir, "DayZ Library");
      const game = path.join(library, "steamapps", "common", "DayZ");
      await fs.promises.mkdir(staleWorkshop, { recursive: true });
      await fs.promises.mkdir(game, { recursive: true });
      await fs.promises.writeFile(path.join(game, "DayZ_x64.exe"), "");
      await fs.promises.mkdir(path.join(owner, "steamapps"), { recursive: true });
      await fs.promises.writeFile(path.join(owner, "steamapps", "libraryfolders.vdf"), `"path" "${library}"`);
      await expect(usesFlatpakSteam("")).resolves.toBe(flatpak);
      await expect(usesFlatpakSteam(staleWorkshop)).resolves.toBe(flatpak);
    });

    test("detects Flatpak Steam through a native-looking symlink or a selected Workshop folder", async () => {
      const { usesFlatpakSteam, getSteamDirCandidates } = require("../../src/main/steamPaths");
      const [nativeRoot, , flatpakRoot] = getSteamDirCandidates();
      const library = path.join(flatpakRoot, "steamapps", "workshop");
      await fs.promises.mkdir(library, { recursive: true });
      await fs.promises.mkdir(path.dirname(nativeRoot), { recursive: true });
      await fs.promises.symlink(flatpakRoot, nativeRoot);
      await expect(usesFlatpakSteam()).resolves.toBe(true);
      await expect(usesFlatpakSteam(library)).resolves.toBe(true);
    });

    test("detects Flatpak Steam when os.homedir() traverses a symlink", async () => {
      const realHome = path.join(tmpDir, "var-home");
      const linkedHome = path.join(tmpDir, "home");
      await fs.promises.mkdir(realHome, { recursive: true });
      await fs.promises.symlink(realHome, linkedHome);
      os.homedir.mockReturnValue(linkedHome);

      const { usesFlatpakSteam, getFlatpakSteamDir, _clearCache } = require("../../src/main/steamPaths");
      _clearCache();
      const flatpakRoot = getFlatpakSteamDir();
      const library = path.join(flatpakRoot, "steamapps", "workshop");
      await fs.promises.mkdir(library, { recursive: true });
      await expect(usesFlatpakSteam()).resolves.toBe(true);
      await expect(usesFlatpakSteam(library)).resolves.toBe(true);
    });

    test("detects Flatpak Steam when an external Workshop library is registered only in Flatpak libraryfolders.vdf", async () => {
      const { usesFlatpakSteam, getSteamDirCandidates, getSteamLibraryPathsAsync, getSteamGameProcessLogPathsAsync } =
        require("../../src/main/steamPaths");
      const [nativeRoot, , flatpakRoot] = getSteamDirCandidates();
      const externalLibrary = path.join(tmpDir, "ExternalDrive", "SteamLibrary");
      const externalWorkshop = path.join(externalLibrary, "steamapps", "workshop", "content", "221100");
      await fs.promises.mkdir(path.join(nativeRoot, "steamapps"), { recursive: true });
      await fs.promises.mkdir(path.join(flatpakRoot, "steamapps"), { recursive: true });
      await fs.promises.mkdir(externalWorkshop, { recursive: true });
      await fs.promises.writeFile(
        path.join(nativeRoot, "steamapps", "libraryfolders.vdf"),
        `"libraryfolders"\n{\n  "0"\n  {\n    "path"\t\t"${nativeRoot.replace(/\\/g, "\\\\")}"\n  }\n}\n`,
        "utf8",
      );
      await fs.promises.writeFile(
        path.join(flatpakRoot, "steamapps", "libraryfolders.vdf"),
        `"libraryfolders"\n{\n  "0"\n  {\n    "path"\t\t"${flatpakRoot.replace(/\\/g, "\\\\")}"\n  }\n  "1"\n  {\n    "path"\t\t"${externalLibrary.replace(/\\/g, "\\\\")}"\n  }\n}\n`,
        "utf8",
      );

      await expect(getSteamLibraryPathsAsync(flatpakRoot)).resolves.toContain(externalLibrary);
      await expect(usesFlatpakSteam(externalWorkshop)).resolves.toBe(true);
      const logPaths = await getSteamGameProcessLogPathsAsync(externalWorkshop);
      expect(logPaths[0]).toBe(path.join(flatpakRoot, "logs", "gameprocess_log.txt"));
      expect(logPaths).toContain(path.join(nativeRoot, "logs", "gameprocess_log.txt"));
    });

    test("keeps native Steam when an external Workshop library is registered only in native libraryfolders.vdf", async () => {
      const { usesFlatpakSteam, getSteamDirCandidates, getSteamGameProcessLogPathsAsync } =
        require("../../src/main/steamPaths");
      const [nativeRoot, , flatpakRoot] = getSteamDirCandidates();
      const externalLibrary = path.join(tmpDir, "NativeDrive", "SteamLibrary");
      const externalWorkshop = path.join(externalLibrary, "steamapps", "workshop", "content", "221100");
      await fs.promises.mkdir(path.join(nativeRoot, "steamapps"), { recursive: true });
      await fs.promises.mkdir(path.join(flatpakRoot, "steamapps"), { recursive: true });
      await fs.promises.mkdir(externalWorkshop, { recursive: true });
      await fs.promises.writeFile(
        path.join(nativeRoot, "steamapps", "libraryfolders.vdf"),
        `"libraryfolders"\n{\n  "0"\n  {\n    "path"\t\t"${externalLibrary.replace(/\\/g, "\\\\")}"\n  }\n}\n`,
        "utf8",
      );
      await fs.promises.writeFile(
        path.join(flatpakRoot, "steamapps", "libraryfolders.vdf"),
        `"libraryfolders"\n{\n  "0"\n  {\n    "path"\t\t"${flatpakRoot.replace(/\\/g, "\\\\")}"\n  }\n}\n`,
        "utf8",
      );

      await expect(usesFlatpakSteam(externalWorkshop)).resolves.toBe(false);
      const logPaths = await getSteamGameProcessLogPathsAsync(externalWorkshop);
      expect(logPaths[0]).toBe(path.join(nativeRoot, "logs", "gameprocess_log.txt"));
    });

    test("getSteamInstallPathAsync returns first matched candidate", async () => {
      const targetDir = path.join(tmpDir, ".steam", "steam");
      fs.mkdirSync(targetDir, { recursive: true });

      const { getSteamInstallPathAsync, _clearCache } = require("../../src/main/steamPaths");
      _clearCache();

      const result = await getSteamInstallPathAsync();
      expect(result).toBe(targetDir);
    });

    test("getSteamInstallPathAsync returns fallback if no matches", async () => {
      const { getSteamInstallPathAsync, _clearCache } = require("../../src/main/steamPaths");
      _clearCache();

      const expectedFallback = path.join(tmpDir, ".local", "share", "Steam");
      const result = await getSteamInstallPathAsync();
      expect(result).toBe(expectedFallback);
    });

    test("findDayzWorkshopFolderAsync parses libraryfolders.vdf", async () => {
      const steamDir = path.join(tmpDir, ".local", "share", "Steam");
      fs.mkdirSync(steamDir, { recursive: true });

      const vdfPath = path.join(steamDir, "steamapps", "libraryfolders.vdf");
      fs.mkdirSync(path.dirname(vdfPath), { recursive: true });

      const fakeLibraryFolders = `
        "libraryfolders"
        {
          "0"
          {
            "path"    "${tmpDir.replace(/\\/g, "\\\\")}/AsyncCustomLibrary"
          }
        }
      `;
      fs.writeFileSync(vdfPath, fakeLibraryFolders, "utf8");

      const customWorkshop = path.join(tmpDir, "AsyncCustomLibrary", "steamapps", "workshop", "content", "221100");
      fs.mkdirSync(customWorkshop, { recursive: true });

      const { findDayzWorkshopFolderAsync, _clearCache } = require("../../src/main/steamPaths");
      _clearCache();

      const result = await findDayzWorkshopFolderAsync();
      expect(result).toBe(customWorkshop);
    });

    test("findDayzWorkshopFolderAsync falls back to main workshop folder", async () => {
      const steamDir = path.join(tmpDir, ".local", "share", "Steam");
      const mainWorkshop = path.join(steamDir, "steamapps", "workshop", "content", "221100");
      fs.mkdirSync(mainWorkshop, { recursive: true });

      const { findDayzWorkshopFolderAsync, _clearCache } = require("../../src/main/steamPaths");
      _clearCache();

      const result = await findDayzWorkshopFolderAsync();
      expect(result).toBe(mainWorkshop);
    });

    test("findDayzWorkshopFolderAsync returns empty string if not found", async () => {
      const { findDayzWorkshopFolderAsync, _clearCache } = require("../../src/main/steamPaths");
      _clearCache();

      const result = await findDayzWorkshopFolderAsync();
      expect(result).toBe("");
    });

    describe("findDayzSteamappsFolderAsync", () => {
      test("finds steamapps directly from modDirectory when DayZ_x64.exe exists", async () => {
        const steamappsDir = path.join(tmpDir, "PrimaryLibrary", "steamapps");
        const dayzExe = path.join(steamappsDir, "common", "DayZ", "DayZ_x64.exe");
        fs.mkdirSync(path.dirname(dayzExe), { recursive: true });
        fs.writeFileSync(dayzExe, "dummy");

        const modDir = path.join(steamappsDir, "workshop", "content", "221100");
        fs.mkdirSync(modDir, { recursive: true });

        const { findDayzSteamappsFolderAsync, _clearCache } = require("../../src/main/steamPaths");
        _clearCache();

        const result = await findDayzSteamappsFolderAsync(modDir);
        expect(result).toBe(steamappsDir);
      });

      test("finds steamapps from secondary library in libraryfolders.vdf when modDir lacks DayZ_x64.exe", async () => {
        const defaultSteamDir = path.join(tmpDir, ".local", "share", "Steam");
        fs.mkdirSync(defaultSteamDir, { recursive: true });

        const secondaryLibrary = path.join(tmpDir, "SecondaryLibrary");
        const secondarySteamapps = path.join(secondaryLibrary, "steamapps");
        const secondaryDayzExe = path.join(secondarySteamapps, "common", "DayZ", "DayZ_x64.exe");
        fs.mkdirSync(path.dirname(secondaryDayzExe), { recursive: true });
        fs.writeFileSync(secondaryDayzExe, "dummy");

        const vdfPath = path.join(defaultSteamDir, "steamapps", "libraryfolders.vdf");
        fs.mkdirSync(path.dirname(vdfPath), { recursive: true });
        const vdfContent = `
          "libraryfolders"
          {
            "0"
            {
              "path"    "${secondaryLibrary.replace(/\\/g, "\\\\")}"
            }
          }
        `;
        fs.writeFileSync(vdfPath, vdfContent, "utf8");

        const { findDayzSteamappsFolderAsync, _clearCache } = require("../../src/main/steamPaths");
        _clearCache();

        // modDir is elsewhere (e.g. symlinked or unverified)
        const result = await findDayzSteamappsFolderAsync("/custom/symlinked/mods");
        expect(result).toBe(secondarySteamapps);
      });

      test("falls back to modDirectory steamapps if no library folders match", async () => {
        const modDir = "/custom/path/steamapps/workshop/content/221100";
        const { findDayzSteamappsFolderAsync, _clearCache } = require("../../src/main/steamPaths");
        _clearCache();

        const result = await findDayzSteamappsFolderAsync(modDir);
        expect(result).toBe("/custom/path/steamapps");
      });
    });

    test("R16: getDayzLogsCandidatePathsAsync includes secondary libraries and Flatpak candidates without duplicates", async () => {
      const defaultSteamDir = path.join(tmpDir, ".local", "share", "Steam");
      fs.mkdirSync(defaultSteamDir, { recursive: true });
      const secondaryLibrary = path.join(tmpDir, "SecondaryLibrary");
      const vdfPath = path.join(defaultSteamDir, "steamapps", "libraryfolders.vdf");
      fs.mkdirSync(path.dirname(vdfPath), { recursive: true });
      fs.writeFileSync(
        vdfPath,
        `"libraryfolders"\n{\n  "0"\n  {\n    "path"\t\t"${defaultSteamDir.replace(/\\/g, "\\\\")}"\n  }\n  "1"\n  {\n    "path"\t\t"${secondaryLibrary.replace(/\\/g, "\\\\")}"\n  }\n}\n`,
        "utf8",
      );

      const { getDayzLogsCandidatePathsAsync, _clearCache } = require("../../src/main/steamPaths");
      _clearCache();

      const candidates = await getDayzLogsCandidatePathsAsync();
      expect(candidates.some((p) => p.startsWith(secondaryLibrary))).toBe(true);
      expect(
        candidates.some((p) => p.includes("com.valvesoftware.Steam")),
      ).toBe(true);
      expect(new Set(candidates).size).toBe(candidates.length);
    });
  });
});
