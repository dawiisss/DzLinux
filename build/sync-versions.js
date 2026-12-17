const fs = require("node:fs/promises");
const { createReadStream } = require("node:fs");
const { createHash } = require("node:crypto");
const path = require("node:path");

function releaseParts(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:\+[0-9A-Za-z.-]+)?$/.exec(value);
  if (!match) throw new Error(`Invalid stable release ${value}`);
  return match.slice(1).map((part) => BigInt(part));
}

function newerPin(pin, version) {
  const left = releaseParts(pin);
  const right = releaseParts(version);
  const index = left.findIndex((part, i) => part !== right[i]);
  return index >= 0 && left[index] > right[index];
}

async function syncVersions(rootDir = path.resolve(__dirname, ".."), archivePath, overrideVersion) {
  // 1. Determine target version (overrideVersion takes precedence over package.json)
  let version = overrideVersion;
  if (version === undefined) {
    const pkgPath = path.join(rootDir, "package.json");
    const pkgContent = await fs.readFile(pkgPath, "utf8");
    ({ version } = JSON.parse(pkgContent));
  }
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`Invalid version in package.json: ${String(version)}`);
  }
  console.log(`Syncing build configs to version: ${version}`);

  const flatpakPath = path.join(rootDir, "build", "com.dawiisss.dzlinux.yml");
  const flatpakContent = await fs.readFile(flatpakPath, "utf8");
  const flatpakSource = /url: https:\/\/github\.com\/dawiisss\/DzLinux\/releases\/download\/v([^/]+)\/[^/\r\n]+\.tar\.gz\r?\n(\s*)sha256: [0-9a-fA-F]{64}/;
  const currentSource = flatpakContent.match(flatpakSource);
  if (!currentSource) throw new Error("Expected a versioned release URL and SHA-256 checksum in the Flatpak manifest");

  const pkgbuildPath = path.join(rootDir, "build", "PKGBUILD");
  const pkgbuildContent = await fs.readFile(pkgbuildPath, "utf8");
  const pkgverRegex = /^pkgver=(.+)$/m;
  const pkgrelRegex = /^pkgrel=(.+)$/m;
  const pkgbuildChecksumRegex = /^sha256sums=\('[0-9a-fA-F]{64}'\)$/m;
  const currentPkgver = pkgbuildContent.match(pkgverRegex);
  if (!currentPkgver) {
    throw new Error("Expected pkgver= entry not found in build/PKGBUILD");
  }
  if (!pkgbuildChecksumRegex.test(pkgbuildContent)) {
    throw new Error("Expected a pinned SHA-256 checksum in build/PKGBUILD");
  }

  let updatedFlatpak = flatpakContent;
  let updatedPkgbuild = pkgbuildContent;
  if (archivePath) {
    if (version.includes("-")) {
      throw new Error(`PKGBUILD pkgver cannot contain hyphens: ${version}`);
    }
    if ([currentSource[1], currentPkgver[1].trim()].some((pin) => newerPin(pin, version))) {
      console.log(`A newer release is already pinned. Skipping v${version}.`);
      return;
    }
    const archiveName = `dzlinux-${version}.tar.gz`;
    if (path.basename(archivePath) !== archiveName) throw new Error(`Expected release archive ${archiveName}`);
    const digest = createHash("sha256");
    for await (const chunk of createReadStream(archivePath)) digest.update(chunk);
    const sha256 = digest.digest("hex");
    const eol = flatpakContent.includes("\r\n") ? "\r\n" : "\n";
    updatedFlatpak = flatpakContent.replace(flatpakSource, (_source, _version, indent) =>
      `url: https://github.com/dawiisss/DzLinux/releases/download/v${version}/${archiveName}${eol}${indent}sha256: ${sha256}`,
    );
    updatedPkgbuild = pkgbuildContent
      .replace(pkgverRegex, `pkgver=${version}`)
      .replace(pkgbuildChecksumRegex, `sha256sums=('${sha256}')`);
    if (currentPkgver[1].trim() !== version && pkgrelRegex.test(updatedPkgbuild)) {
      updatedPkgbuild = updatedPkgbuild.replace(pkgrelRegex, "pkgrel=1");
    }
  } else {
    if (currentSource[1] !== version) {
      console.log(`Flatpak remains pinned to v${currentSource[1]}. Pass the published release archive to update its URL and checksum together.`);
    }
    if (currentPkgver[1] !== version) {
      console.log(`PKGBUILD remains pinned to v${currentPkgver[1]}. Pass the published release archive to update its version and checksum together.`);
    }
  }

  if (updatedPkgbuild !== pkgbuildContent) {
    await fs.writeFile(pkgbuildPath, updatedPkgbuild, "utf8");
    console.log("Updated build/PKGBUILD");
  } else if (currentPkgver[1] === version) {
    console.log("build/PKGBUILD is already up to date");
  }

  if (updatedFlatpak !== flatpakContent) {
    await fs.writeFile(flatpakPath, updatedFlatpak, "utf8");
    console.log("Updated build/com.dawiisss.dzlinux.yml");
  }

  console.log("Version synchronization completed successfully.");
}

if (require.main === module) {
  let archiveArg;
  let versionArg;
  const cliArgs = process.argv.slice(2);
  for (let i = 0; i < cliArgs.length; i++) {
    if (cliArgs[i] === "--version" && cliArgs[i + 1]) {
      versionArg = cliArgs[++i];
    } else if (!archiveArg) {
      archiveArg = cliArgs[i];
    }
  }
  syncVersions(undefined, archiveArg, versionArg).catch((err) => {
    console.error("Failed to sync versions:", err.message);
    process.exit(1);
  });
}

module.exports = { syncVersions, newerPin };
