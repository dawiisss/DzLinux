const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { isValidPort, isSafeModDirectory, canonicalHost } = require("../../src/main/validation");
const { writeJsonAtomically } = require("../../src/main/fileUtils");
const { syncVersions } = require("../../build/sync-versions");

describe("security and reliability hardening", () => {
  describe("validation", () => {
    test("isValidPort rejects booleans, arrays, and objects", () => {
      expect(isValidPort(true)).toBe(false);
      expect(isValidPort(false)).toBe(false);
      expect(isValidPort([2302])).toBe(false);
      expect(isValidPort({})).toBe(false);
      expect(isValidPort(2302)).toBe(true);
      expect(isValidPort("2302")).toBe(true);
    });

    test("isSafeModDirectory rejects root, bare home, relative, and system paths", () => {
      expect(isSafeModDirectory("/")).toBe(false);
      expect(isSafeModDirectory(os.homedir())).toBe(false);
      expect(isSafeModDirectory("/etc")).toBe(false);
      expect(isSafeModDirectory("/etc/ssh")).toBe(false);
      expect(isSafeModDirectory("/proc")).toBe(false);
      expect(isSafeModDirectory("/usr")).toBe(false);
      expect(isSafeModDirectory("relative/path")).toBe(false);
      expect(isSafeModDirectory("/home/user/.steam/steam/steamapps/workshop/content/221100")).toBe(true);
    });

    test("canonicalHost canonicalizes IPv6 and lowercases hostnames", () => {
      expect(canonicalHost("Example.COM")).toBe("example.com");
      expect(canonicalHost("2001:0db8:0000:0000:0000:0000:0000:0001")).toBe("2001:db8::1");
      expect(canonicalHost("[::1]")).toBe("::1");
    });
  });

  describe("fileUtils.writeJsonAtomically", () => {
    test("rejects non-serializable undefined values cleanly", async () => {
      await expect(writeJsonAtomically("/tmp/unused.json", undefined)).rejects.toThrow(
        "not JSON-serializable",
      );
    });
  });

  describe("syncVersions hardening", () => {
    let tmpDir;
    const oldHash = "b".repeat(64);

    beforeEach(async () => {
      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "dzlinux-sync-hardening-"));
      await fs.mkdir(path.join(tmpDir, "build"), { recursive: true });
      await fs.writeFile(path.join(tmpDir, "package.json"), JSON.stringify({ version: "2.2.0" }), "utf8");
      await fs.writeFile(
        path.join(tmpDir, "build", "com.dawiisss.dzlinux.yml"),
        `modules:\r\n  - name: dzlinux\r\n    sources:\r\n      - type: archive\r\n        url: https://github.com/dawiisss/DzLinux/releases/download/v2.1.3/dzlinux-2.1.3.tar.gz\r\n        sha256: ${oldHash}\r\n`,
        "utf8",
      );
      await fs.writeFile(
        path.join(tmpDir, "build", "PKGBUILD"),
        `pkgname=dzlinux-bin\npkgver=2.1.3\npkgrel=3\nsha256sums=('${oldHash}')\n`,
        "utf8",
      );
    });

    afterEach(async () => {
      await fs.rm(tmpDir, { recursive: true, force: true });
    });

    test("rejects prerelease hyphen versions for PKGBUILD when archive is passed", async () => {
      const archive = path.join(tmpDir, "dzlinux-2.2.0-rc.1.tar.gz");
      await fs.writeFile(archive, "payload");
      const logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
      try {
        await expect(syncVersions(tmpDir, archive, "2.2.0-rc.1")).rejects.toThrow("cannot contain hyphens");
      } finally {
        logSpy.mockRestore();
      }
    });

    test("handles CRLF Flatpak manifest, resets pkgrel to 1 on version bump, and respects overrideVersion", async () => {
      const archive = path.join(tmpDir, "dzlinux-2.1.4.tar.gz");
      const payload = Buffer.from("release-2.1.4");
      await fs.writeFile(archive, payload);
      const expected = createHash("sha256").update(payload).digest("hex");

      const logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
      try {
        await syncVersions(tmpDir, archive, "2.1.4");
        const flatpak = await fs.readFile(path.join(tmpDir, "build", "com.dawiisss.dzlinux.yml"), "utf8");
        const pkgbuild = await fs.readFile(path.join(tmpDir, "build", "PKGBUILD"), "utf8");
        expect(flatpak).toContain(`v2.1.4/dzlinux-2.1.4.tar.gz\r\n        sha256: ${expected}`);
        expect(pkgbuild).toContain("pkgver=2.1.4");
        expect(pkgbuild).toContain("pkgrel=1");
        expect(pkgbuild).toContain(`sha256sums=('${expected}')`);
      } finally {
        logSpy.mockRestore();
      }
    });
  });

  describe("logger Error formatting", () => {
    test("logs Error message and stack instead of empty {}", async () => {
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "dzlinux-logger-err-"));
      const origLog = console.log;
      const origWarn = console.warn;
      const origError = console.error;
      jest.resetModules();
      jest.doMock("electron", () => ({ app: { getPath: () => tmpDir } }), { virtual: true });
      const logger = require("../../src/main/logger");
      try {
        await logger.initLogger();
        console.error("Boom:", new Error("something broke"));
        await logger.closeLogger();
        const content = await fs.readFile(logger.getLogFilePath(), "utf8");
        expect(content).toContain("something broke");
        expect(content).not.toContain("Boom: {}");
      } finally {
        console.log = origLog;
        console.warn = origWarn;
        console.error = origError;
        jest.unmock("electron");
        await fs.rm(tmpDir, { recursive: true, force: true });
      }
    });
  });
});
