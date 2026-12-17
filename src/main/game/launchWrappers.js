const fs = require("node:fs");
const path = require("node:path");
const { parseLaunchTokens, LAUNCH_ENV_ASSIGNMENT } = require("./prepareEnv");

const wrapperNames = new Set(["gamemoderun", "mangohud", "gamescope", "prime-run", "taskset", "nice", "obs-gamecapture"]);
const binDirs = ["/usr/bin", "/usr/local/bin", "/bin", "/run/current-system/sw/bin", "/app/bin"];
const trustedRoots = ["/usr/", "/bin/", "/nix/store/", "/app/"];
const numericEnv = new Set([
  "PROTON_LOG", "PROTON_NO_ESYNC", "PROTON_NO_FSYNC", "PROTON_ENABLE_WAYLAND",
  "PROTON_USE_WINED3D", "PROTON_ENABLE_NVAPI", "PROTON_HIDE_NVIDIA_GPU",
  "DXVK_ASYNC", "DXVK_FRAME_RATE", "MANGOHUD", "OBS_VKCAPTURE", "ENABLE_VKBASALT",
  "WINE_FULLSCREEN_FSR", "WINE_FULLSCREEN_FSR_STRENGTH", "MALLOC_TRIM_THRESHOLD_",
]);
const dimensions = new Set(["-w", "-h", "-W", "-H", "-r", "-o", "--nested-width", "--nested-height",
  "--output-width", "--output-height", "--nested-refresh", "--nested-unfocused-refresh"]);
const switches = new Set(["-e", "-f", "-b", "-g", "--steam", "--fullscreen", "--borderless", "--grab", "--force-grab-cursor",
  "--hdr-enabled", "--adaptive-sync", "--immediate-flips", "--expose-wayland", "--mangoapp"]);
const scaleModes = new Set(["auto", "integer", "fit", "fill", "stretch"]);
const filters = new Set(["linear", "nearest", "fsr", "nis", "pixel"]);

async function wrapperExecutable(token) {
  const name = path.basename(token);
  const candidates = binDirs.map(dir => path.join(dir, name));
  if (!wrapperNames.has(name) || (token !== name && !candidates.includes(token))) {
    throw new Error("Disallowed launch wrapper command");
  }
  for (const candidate of token === name ? candidates : [token]) {
    try {
      const real = await fs.promises.realpath(candidate);
      if (!trustedRoots.some(root => real.startsWith(root))) continue;
      await fs.promises.access(real, fs.constants.X_OK);
      if ((await fs.promises.stat(real)).isFile()) return candidate;
    } catch { /* Try the next system location. */ }
  }
  throw new Error(`Could not find an installed ${name} wrapper`);
}

function takeValue(tokens, pattern, option) {
  const value = tokens.shift();
  if (!value || !pattern.test(value)) throw new Error(`Invalid value for ${option}`);
  return value;
}

function wrapperOptions(name, tokens) {
  const options = [];
  if (name === "gamescope") {
    while (tokens[0]?.startsWith("-") && tokens[0] !== "--") {
      const option = tokens.shift();
      options.push(option);
      if (dimensions.has(option)) options.push(takeValue(tokens, /^\d{1,5}$/, option));
      else if (["-S", "--scaler", "-F", "--filter"].includes(option)) {
        const modes = option === "-S" || option === "--scaler" ? scaleModes : filters;
        const value = tokens.shift();
        if (!modes.has(value)) throw new Error(`Invalid value for ${option}`);
        options.push(value);
      } else if (!switches.has(option)) throw new Error("Unsupported gamescope option");
    }
    if (tokens[0] === "--") tokens.shift();
    options.push("--");
  } else if (name === "taskset") {
    if (["-c", "--cpu-list"].includes(tokens[0])) {
      options.push(tokens.shift(), takeValue(tokens, /^\d+(?:-\d+(?::\d+)?)?(?:,\d+(?:-\d+(?::\d+)?)?)*$/, "CPU list"));
    } else {
      options.push(takeValue(tokens, /^(?:0x)?[a-f\d]+(?:,[a-f\d]+)*$/i, "CPU mask"));
    }
  } else if (name === "nice") {
    if (tokens[0] === "-n" || tokens[0] === "--adjustment") {
      options.push(tokens.shift(), takeValue(tokens, /^-?\d{1,2}$/, "nice adjustment"));
    } else if (/^(?:--adjustment=-?\d{1,2}|-\d{1,2})$/.test(tokens[0])) options.push(tokens.shift());
    if (tokens[0] === "--") tokens.shift();
  } else if (name === "mangohud" && tokens[0] === "--dlsym") options.push(tokens.shift());
  return options;
}

async function protonCommand(settings, env, gameArgs) {
  const tokens = parseLaunchTokens(settings.launchParams || "");
  const hasTemplate = (settings.launchParams || "").includes("%command%");
  let prefix = [];
  let suffix = [];
  if (hasTemplate) {
    const index = tokens.findIndex(token => token.includes("%command%"));
    const marker = tokens[index];
    prefix = tokens.slice(0, index);
    suffix = tokens.slice(index + 1);
    const legacyGamescope = marker === "--exec=%command%" && prefix.some(t => path.basename(t) === "gamescope");
    if ((marker !== "%command%" && !legacyGamescope) || suffix.some(t => t.includes("%command%"))) {
      throw new Error("Use a single %command% as the game command");
    }
  }
  while (prefix.length && LAUNCH_ENV_ASSIGNMENT.test(prefix[0])) {
    const [, key, rawValue] = prefix.shift().match(LAUNCH_ENV_ASSIGNMENT);
    const value = rawValue.startsWith('"') && rawValue.endsWith('"') && rawValue.length >= 2
      ? rawValue.slice(1, -1)
      : rawValue;
    const allowed = key === "MALLOC_TRIM_THRESHOLD_"
      ? /^-?\d{1,10}$/.test(value)
      : numericEnv.has(key)
        ? /^\d{1,10}$/.test(value)
        : key === "DXVK_HUD" && /^[a-z\d_,.=-]{1,160}$/i.test(value);
    if (!allowed) throw new Error(`Disallowed launch environment variable: ${key}`);
    env[key] = value;
  }
  const args = [];
  const names = new Set();
  while (prefix.length) {
    const token = prefix.shift();
    const name = path.basename(token);
    const exe = await wrapperExecutable(token);
    args.push(exe, ...wrapperOptions(name, prefix));
    names.add(name);
  }
  for (const [enabled, name] of [[settings.enableGameMode, "gamemoderun"], [settings.mangoHudEnabled, "mangohud"]]) {
    if (enabled && !names.has(name)) args.push(await wrapperExecutable(name));
  }
  return [...args, settings.protonPath, ...gameArgs, ...suffix];
}

module.exports = { protonCommand };
