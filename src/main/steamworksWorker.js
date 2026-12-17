const steamworks = require("steamworks.js");
let client = null;

function shutdownAndExit() {
  if (client) {
    try {
      client.localplayer.disconnect();
    } catch {}
  }
  process.exit(0);
}

process.on("SIGTERM", shutdownAndExit);
process.on("disconnect", shutdownAndExit);

function safeSend(message) {
  if (process.connected === false || typeof process.send !== "function") return;
  try {
    process.send(message);
  } catch {
    // Parent IPC channel closed
  }
}

function init() {
  if (client) return true;
  try {
    client = steamworks.init(221100);
    return true;
  } catch {
    return false;
  }
}

function safeBigInt(val) {
  try {
    const parsed = BigInt(val);
    return parsed > 0n ? parsed : null;
  } catch {
    return null;
  }
}

process.on("message", async (msg) => {
  if (!msg || typeof msg !== "object") return;
  const { id, type, payload } = msg;

  if (type === "init") {
    const success = init();
    safeSend({
      id,
      result: success,
      error: success ? undefined : "Failed to init steamworks",
    });
    return;
  }

  if (!init()) {
    safeSend({ id, error: "Failed to init steamworks" });
    return;
  }

  try {
    if (type === "getUserProfile") {
      const name = client.localplayer.getName();
      safeSend({ id, result: { name } });
    } else if (type === "subscribeMod") {
      const bigId = safeBigInt(payload);
      if (!bigId) {
        safeSend({ id, error: "Invalid mod ID" });
        return;
      }
      await client.workshop.subscribe(bigId);
      const queued = client.workshop.download(bigId, true);
      safeSend({ id, result: queued });
    } else if (type === "unsubscribeMod") {
      const bigId = safeBigInt(payload);
      if (!bigId) {
        safeSend({ id, error: "Invalid mod ID" });
        return;
      }
      await client.workshop.unsubscribe(bigId);
      safeSend({ id, result: true });
    } else if (type === "getModState") {
      const bigId = safeBigInt(payload);
      if (!bigId) {
        safeSend({ id, error: "Invalid mod ID" });
        return;
      }
      const state = client.workshop.state(bigId);
      safeSend({ id, result: state });
    } else if (type === "getDownloadProgress") {
      const bigId = safeBigInt(payload);
      if (!bigId) {
        safeSend({ id, result: null });
        return;
      }
      const info = client.workshop.downloadInfo(bigId);
      if (info && info.total > 0n) {
        safeSend({
          id,
          result: {
            progress: Number(info.current) / Number(info.total),
            current: Number(info.current),
            total: Number(info.total),
          },
        });
      } else {
        safeSend({ id, result: null });
      }
    } else if (type === "getSubscribedMods") {
      const MAX_SUBSCRIBED = 5000;
      const items = client.workshop.getSubscribedItems();
      if (items.length > MAX_SUBSCRIBED) {
        console.warn(
          `Subscribed mods list truncated: ${items.length} items found, capped at ${MAX_SUBSCRIBED}`,
        );
      }
      const result = items.slice(0, MAX_SUBSCRIBED).map((i) => i.toString());
      safeSend({ id, result });
    } else {
      safeSend({ id, error: `Unknown message type: ${type}` });
    }
  } catch (e) {
    safeSend({ id, error: e.message });
  }
});
