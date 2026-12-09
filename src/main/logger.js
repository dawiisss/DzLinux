const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const { app } = require("electron");

const LOG_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const LOG_MAX_BYTES = 10 * 1024 * 1024; // 10 MB cap during startup pruning
const LOG_DIR = path.join(app.getPath("userData"), "logs");
const LOG_FILE = path.join(LOG_DIR, "dzlinux.log");

let logStream = null;
let consoleWrapped = false;

function getTimestamp() {
  return new Date().toISOString();
}

function formatArgs(args) {
  return args
    .map((a) => {
      if (typeof a === "string") return a;
      if (a instanceof Error) {
        return a.stack || `${a.name || "Error"}: ${a.message || ""}`;
      }
      try {
        return JSON.stringify(a, null, 2);
      } catch {
        return String(a);
      }
    })
    .join(" ");
}

/**
 * Prune log entries older than LOG_MAX_AGE_MS using streaming I/O
 * to avoid loading multi-megabyte log files into memory at startup.
 */
async function pruneOldEntries() {
  try {
    await fs.promises.access(LOG_FILE);
  } catch {
    return; // File doesn't exist yet
  }

  const tempFile = `${LOG_FILE}.${process.pid}.${Date.now()}.tmp`;
  try {
    const cutoff = Date.now() - LOG_MAX_AGE_MS;
    const kept = [];
    let keptBytes = 0;
    let lastLineWasKept = false;

    const readStream = fs.createReadStream(LOG_FILE, { encoding: "utf-8" });
    const rl = readline.createInterface({ input: readStream, crlfDelay: Infinity });

    for await (const line of rl) {
      if (!line.trim()) continue;
      // Lines are formatted as: [2026-07-03T04:00:00.000Z] [LEVEL] message
      const match = line.match(/^\[(\d{4}-\d{2}-\d{2}T[\d:.]+Z?)\]/);
      if (match) {
        const ts = new Date(match[1]).getTime();
        if (ts >= cutoff) {
          kept.push(line);
          keptBytes += Buffer.byteLength(line, "utf-8") + 1;
          lastLineWasKept = true;
        } else {
          lastLineWasKept = false;
        }
      } else if (lastLineWasKept) {
        // Continuation line (stack trace, multi-line output) — keep if parent entry was kept
        kept.push(line);
        keptBytes += Buffer.byteLength(line, "utf-8") + 1;
      }

      // Enforce memory/disk cap by dropping oldest lines when exceeding LOG_MAX_BYTES
      while (keptBytes > LOG_MAX_BYTES && kept.length > 1) {
        const dropped = kept.shift();
        keptBytes -= Buffer.byteLength(dropped, "utf-8") + 1;
      }
    }

    await fs.promises.writeFile(
      tempFile,
      kept.join("\n") + (kept.length ? "\n" : ""),
      "utf-8",
    );
    await fs.promises.rename(tempFile, LOG_FILE);
  } catch (err) {
    await fs.promises.unlink(tempFile).catch(() => {});
    // Don't let pruning failures break startup
    process.stderr.write(
      `[logger] Failed to prune old log entries: ${err.message}\n`,
    );
  }
}

/**
 * Initialize the file logger. Intercepts console.log, console.warn, and console.error
 * and writes timestamped entries to the log file.
 */
async function initLogger() {
  if (logStream) return;

  try {
    await fs.promises.mkdir(LOG_DIR, { recursive: true });
  } catch {
    // Directory likely already exists
  }

  await pruneOldEntries();

  const stream = fs.createWriteStream(LOG_FILE, { flags: "a" });
  logStream = stream;

  // Prevent unhandled 'error' events from crashing the process
  stream.on("error", (err) => {
    process.stderr.write(`[logger] Write stream error: ${err.message}\n`);
  });

  // Wait for the stream to open the file before accepting writes
  try {
    await new Promise((resolve, reject) => {
      stream.once("open", resolve);
      stream.once("error", reject);
    });
  } catch (err) {
    if (logStream === stream) {
      logStream = null;
    }
    throw err;
  }

  if (!consoleWrapped) {
    consoleWrapped = true;
    const originalLog = console.log.bind(console);
    const originalWarn = console.warn.bind(console);
    const originalError = console.error.bind(console);

    console.log = (...args) => {
      originalLog(...args);
      if (logStream) {
        logStream.write(`[${getTimestamp()}] [INFO] ${formatArgs(args)}\n`);
      }
    };

    console.warn = (...args) => {
      originalWarn(...args);
      if (logStream) {
        logStream.write(`[${getTimestamp()}] [WARN] ${formatArgs(args)}\n`);
      }
    };

    console.error = (...args) => {
      originalError(...args);
      if (logStream) {
        logStream.write(`[${getTimestamp()}] [ERROR] ${formatArgs(args)}\n`);
      }
    };
  }

  console.log("Logger initialized, log file:", LOG_FILE);
}

function getLogFilePath() {
  return LOG_FILE;
}

async function closeLogger() {
  const stream = logStream;
  logStream = null;
  if (!stream) return;
  stream.end();
  await new Promise((resolve) => {
    stream.once("finish", resolve);
    stream.once("close", resolve);
    stream.once("error", resolve);
  });
}

module.exports = { initLogger, getLogFilePath, closeLogger };
