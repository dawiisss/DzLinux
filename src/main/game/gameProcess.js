const fs = require("node:fs");

const GAME_EXECUTABLES = new Set(["dayz_x64.exe", "dayz_be.exe"]);
const POLL_INTERVAL_MS = 3000;
// Long enough for a cold Steam start. If the game never shows up (Steam
// update, a dialog, or a sandbox that hides other processes), stop waiting so
// the Steamworks worker is not disabled indefinitely.
const GAME_START_TIMEOUT_MS = 3 * 60 * 1000;

// Compares whole arguments, so a shell or editor that merely mentions the game
// in a longer string does not count. Arguments may be Unix or Wine paths.
function isGameCommandLine(cmdline) {
  return cmdline
    .split("\0")
    .some((arg) => GAME_EXECUTABLES.has(arg.split(/[\\/]/).pop().toLowerCase()));
}

const PROC_READ_CONCURRENCY = 32;

async function isGameRunning(procDir = "/proc") {
  const entries = await fs.promises.readdir(procDir);
  const pids = entries.filter((entry) => /^\d+$/.test(entry));
  for (let i = 0; i < pids.length; i += PROC_READ_CONCURRENCY) {
    const chunk = pids.slice(i, i + PROC_READ_CONCURRENCY);
    const matches = await Promise.all(
      chunk.map(async (pid) => {
        try {
          const cmdline = await fs.promises.readFile(`${procDir}/${pid}/cmdline`, "latin1");
          return isGameCommandLine(cmdline);
        } catch {
          return false; // The process exited or is not readable.
        }
      }),
    );
    if (matches.includes(true)) return true;
  }
  return false;
}

/**
 * Calls `onEnded` with the outcome of monitoring the DayZ process.
 * The `steam` command cannot be used for
 * this: it exits immediately when forwarding to a running client, and otherwise
 * lives as long as the client does.
 */
function waitForGameEnd(onEnded, {
  procDir = "/proc",
  pollIntervalMs = POLL_INTERVAL_MS,
  startTimeoutMs = GAME_START_TIMEOUT_MS,
} = {}) {
  const deadline = Date.now() + startTimeoutMs;
  let seen = false;

  const poll = async () => {
    let running;
    try {
      running = await isGameRunning(procDir);
    } catch {
      onEnded("proc-unavailable");
      return;
    }
    if (running) seen = true;
    if (!running && (seen || Date.now() >= deadline)) {
      onEnded(seen ? "game-ended" : "start-timeout");
      return;
    }
    setTimeout(poll, pollIntervalMs).unref();
  };

  setTimeout(poll, pollIntervalMs).unref();
}

const STEAM_ADD_PID_RE = /\bAppID 221100 adding PID \d+ as a tracked process\b/;
const STEAM_REMOVE_RUNNING_RE = /\bRemove 221100 from running list\b/;
const LOG_READ_CHUNK_BYTES = 16 * 1024;

async function snapshotSteamGameProcessLogs(logPaths = []) {
  return Promise.all(logPaths.map(async (filePath) => {
    const stats = await fs.promises.stat(filePath).catch(() => null);
    return {
      path: filePath,
      offset: stats?.isFile() ? stats.size : 0,
      dev: stats?.dev,
      ino: stats?.ino,
      remainder: "",
    };
  }));
}

async function readAppendedLogLines(entry) {
  let chunk = "";
  const fh = await fs.promises.open(entry.path, "r");
  try {
    // Inspect the handle we actually read. A rotated log may already be
    // longer than the previous one when the next poll opens it.
    const stats = await fh.stat();
    if (!stats.isFile()) return [];
    if (stats.size < entry.offset || entry.dev !== stats.dev || entry.ino !== stats.ino) {
      entry.offset = 0;
      entry.remainder = "";
    }
    entry.dev = stats.dev;
    entry.ino = stats.ino;
    if (stats.size === entry.offset) return [];
    const buffer = Buffer.alloc(LOG_READ_CHUNK_BYTES);
    while (entry.offset < stats.size) {
      const toRead = Math.min(LOG_READ_CHUNK_BYTES, stats.size - entry.offset);
      const { bytesRead } = await fh.read(buffer, 0, toRead, entry.offset);
      if (!bytesRead) break;
      entry.offset += bytesRead;
      chunk += buffer.toString("utf8", 0, bytesRead);
    }
  } finally {
    await fh.close();
  }

  const lines = (entry.remainder + chunk).split(/\r?\n/);
  entry.remainder = lines.pop() ?? "";
  return lines;
}

function waitForSteamLogGameEnd(onEnded, logStates = [], {
  pollIntervalMs = POLL_INTERVAL_MS,
  startTimeoutMs = GAME_START_TIMEOUT_MS,
} = {}) {
  const states = logStates.map((item) => ({ ...item, remainder: item.remainder || "" }));
  const deadline = Date.now() + startTimeoutMs;
  let seen = false;
  let activeLogPath = null;
  let finished = false;

  const finishOnce = (reason) => {
    if (finished) return;
    finished = true;
    onEnded(reason);
  };

  if (!states.length) {
    finishOnce("start-timeout");
    return;
  }

  const poll = async () => {
    if (finished) return;
    const targets = activeLogPath ? states.filter((s) => s.path === activeLogPath) : states;
    for (const entry of targets) {
      let lines;
      try {
        lines = await readAppendedLogLines(entry);
      } catch {
        continue;
      }
      for (const line of lines) {
        if (STEAM_ADD_PID_RE.test(line)) {
          seen = true;
          activeLogPath = entry.path;
        }
        if (seen && STEAM_REMOVE_RUNNING_RE.test(line)) {
          finishOnce("game-ended");
          return;
        }
      }
    }
    if (!seen && Date.now() >= deadline) {
      finishOnce("start-timeout");
      return;
    }
    setTimeout(poll, pollIntervalMs).unref();
  };

  setTimeout(poll, pollIntervalMs).unref();
}

module.exports = {
  isGameRunning,
  waitForGameEnd,
  snapshotSteamGameProcessLogs,
  waitForSteamLogGameEnd,
};
