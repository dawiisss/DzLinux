const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isGameRunning, waitForGameEnd, snapshotSteamGameProcessLogs, waitForSteamLogGameEnd } = require("../../src/main/game/gameProcess");

describe("gameProcess", () => {
  let procDir;

  const addProcess = (pid, cmdline) => {
    fs.mkdirSync(path.join(procDir, String(pid)));
    fs.writeFileSync(path.join(procDir, String(pid), "cmdline"), cmdline);
  };
  const removeProcess = (pid) => {
    fs.rmSync(path.join(procDir, String(pid)), { recursive: true });
  };
  const waitUntil = async (condition) => {
    for (let i = 0; i < 200 && !condition(); i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
  };

  beforeEach(() => {
    procDir = fs.mkdtempSync(path.join(os.tmpdir(), "dzlinux-proc-"));
  });

  afterEach(() => {
    fs.rmSync(procDir, { recursive: true, force: true });
  });

  describe("isGameRunning", () => {
    test("finds the game by executable and ignores other processes", async () => {
      addProcess(1, ["steam", "-applaunch", "221100", ""].join("\x00"));
      addProcess(5, ["zsh", "-c", "grep DayZ_x64.exe /tmp/notes; echo done", ""].join("\x00"));
      await fs.promises.mkdir(path.join(procDir, "sys"));
      expect(await isGameRunning(procDir)).toBe(false);

      addProcess(2, ["Z:\\steamapps\\common\\DayZ\\DayZ_x64.exe", "-connect=1.2.3.4", ""].join("\x00"));
      expect(await isGameRunning(procDir)).toBe(true);
    });

    test("finds the game as a Unix path argument of a launch wrapper", async () => {
      addProcess(6, ["python3", "/proton/proton", "waitforexitandrun", "/games/DayZ/DayZ_BE.exe", ""].join("\x00"));
      expect(await isGameRunning(procDir)).toBe(true);
    });

    test("skips processes whose cmdline cannot be read", async () => {
      await fs.promises.mkdir(path.join(procDir, "3"));
      expect(await isGameRunning(procDir)).toBe(false);
    });
  });

  describe("waitForGameEnd", () => {
    const fast = () => ({ procDir, pollIntervalMs: 5, startTimeoutMs: 60000 });

    test("waits for the game to start and then exit", async () => {
      const onEnded = jest.fn();
      waitForGameEnd(onEnded, fast());

      await new Promise((r) => setTimeout(r, 30));
      expect(onEnded).not.toHaveBeenCalled(); // Not started yet: still within the timeout.

      addProcess(4, "DayZ_x64.exe\x00");
      await new Promise((r) => setTimeout(r, 30));
      expect(onEnded).not.toHaveBeenCalled();

      removeProcess(4);
      await waitUntil(() => onEnded.mock.calls.length > 0);
      expect(onEnded).toHaveBeenCalledTimes(1);
      expect(onEnded).toHaveBeenCalledWith("game-ended");
    });

    test("gives up when the game never starts", async () => {
      const onEnded = jest.fn();
      waitForGameEnd(onEnded, { procDir, pollIntervalMs: 5, startTimeoutMs: 0 });
      await waitUntil(() => onEnded.mock.calls.length > 0);
      expect(onEnded).toHaveBeenCalledTimes(1);
      expect(onEnded).toHaveBeenCalledWith("start-timeout");
    });

    test("stops waiting when the process list is unavailable", async () => {
      const onEnded = jest.fn();
      waitForGameEnd(onEnded, { procDir: path.join(procDir, "missing"), pollIntervalMs: 5 });
      await waitUntil(() => onEnded.mock.calls.length > 0);
      expect(onEnded).toHaveBeenCalledTimes(1);
      expect(onEnded).toHaveBeenCalledWith("proc-unavailable");
    });
  });

  describe("waitForSteamLogGameEnd", () => {
    test("ignores prior sessions, stays locked past startup timeout while running, and unlocks on Remove 221100", async () => {
      const logFile = path.join(procDir, "gameprocess_log.txt");
      await fs.promises.writeFile(
        logFile,
        "[2026-12-11 10:00:00] AppID 221100 adding PID 100 as a tracked process\n" +
        "[2026-12-11 10:05:00] Remove 221100 from running list\n",
      );
      const states = await snapshotSteamGameProcessLogs([logFile]);
      const onEnded = jest.fn();
      waitForSteamLogGameEnd(onEnded, states, { pollIntervalMs: 5, startTimeoutMs: 120 });

      await new Promise((r) => setTimeout(r, 15));
      expect(onEnded).not.toHaveBeenCalled();

      // Write partial line first, then finish the add-PID line before startup timeout expires.
      await fs.promises.appendFile(logFile, "[2026-12-11 11:00:00] AppID 221100 adding PID ");
      await new Promise((r) => setTimeout(r, 15));
      await fs.promises.appendFile(logFile, "4242 as a tracked process\n");

      // Wait past startTimeoutMs (120ms); lock must stay held while the game is running.
      await new Promise((r) => setTimeout(r, 150));
      expect(onEnded).not.toHaveBeenCalled();

      await fs.promises.appendFile(logFile, "[2026-12-11 11:30:00] Remove 221100 from running list\n");
      await waitUntil(() => onEnded.mock.calls.length > 0);
      expect(onEnded).toHaveBeenCalledTimes(1);
      expect(onEnded).toHaveBeenCalledWith("game-ended");
    });

    test("detects an exit at the beginning of a larger replacement log", async () => {
      const logFile = path.join(procDir, "gameprocess_log.txt");
      const start = "AppID 221100 adding PID 42 as a tracked process\n";
      const end = "Remove 221100 from running list\n";
      await fs.promises.writeFile(logFile, start + end);
      const states = await snapshotSteamGameProcessLogs([logFile]);
      await fs.promises.appendFile(logFile, start);
      const onEnded = jest.fn();
      waitForSteamLogGameEnd(onEnded, states, { pollIntervalMs: 5, startTimeoutMs: 100 });
      await new Promise(resolve => setTimeout(resolve, 130));
      expect(onEnded).not.toHaveBeenCalled();
      await fs.promises.writeFile(logFile + ".next", end + "other process\n".repeat(30));
      await fs.promises.rename(logFile + ".next", logFile);
      await waitUntil(() => onEnded.mock.calls.length > 0);
      expect(onEnded).toHaveBeenCalledWith("game-ended");
    });

    test("times out when the game never enters the running list", async () => {
      const logFile = path.join(procDir, "gameprocess_log.txt");
      await fs.promises.writeFile(logFile, "old content that is longer than the rotated file\n");
      const states = await snapshotSteamGameProcessLogs([logFile]);
      const onEnded = jest.fn();
      waitForSteamLogGameEnd(onEnded, states, { pollIntervalMs: 5, startTimeoutMs: 20 });

      await fs.promises.writeFile(logFile, "[2026-12-11 12:00:00] AppID 99999 adding PID 12 as a tracked process\n");
      await waitUntil(() => onEnded.mock.calls.length > 0);
      expect(onEnded).toHaveBeenCalledTimes(1);
      expect(onEnded).toHaveBeenCalledWith("start-timeout");
    });
  });
});
