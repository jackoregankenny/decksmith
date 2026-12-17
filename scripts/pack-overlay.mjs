#!/usr/bin/env node
/**
 * Deterministic Hot Overlay Packager for Decksmith.
 *
 * Packages compiled UI assets (dist/ -> ui/) and declarative device catalogs
 * (devices/*.json -> devices/) plus a deterministic root manifest.json into a
 * ZIP archive fully compatible with `decksmith-updater` (`extract_zip_safely`).
 *
 * Zero third-party dependencies — uses only Node.js built-ins.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const MAX_BUNDLE_FILES = 500;
const MAX_BUNDLE_BYTES = 25 * 1024 * 1024; // 25 MiB uncompressed

// Fixed DOS timestamp: 2025-01-01 00:00:00 (deterministic across builds)
const DOS_TIME = 0x0000;
const DOS_DATE = 0x5a21;
// Regular file 0o100644 stored in upper 16 bits of external attributes (Unix)
const UNIX_REGULAR_FILE_ATTR = (0o100644 << 16) >>> 0;
// UTF-8 filename flag (bit 11)
const ZIP_FLAG_UTF8 = 0x0800;
// Compression method 8 = Deflate
const ZIP_METHOD_DEFLATE = 8;
// Version made by: Unix (3) + ZIP spec 2.0 (20)
const ZIP_VERSION_MADE_BY = (3 << 8) | 20;
const ZIP_VERSION_NEEDED = 20;

// Precompute IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function compareAscii(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function printUsage() {
  console.log(
    [
      "Usage: node scripts/pack-overlay.mjs [options]",
      "",
      "Options:",
      "  --version <ver>       Overlay version (defaults to package.json version)",
      "  --out-dir <dir>       Output directory (default: out)",
      "  --ui-dir <dir>        Built UI directory (default: dist)",
      "  --devices-dir <dir>   Device catalogs directory (default: devices)",
      "  -h, --help            Show this help message",
    ].join("\n"),
  );
}

function readPackageVersion() {
  const pkgPath = path.resolve(process.cwd(), "package.json");
  if (!fs.existsSync(pkgPath)) {
    throw new Error(`package.json not found at ${pkgPath}; pass --version explicitly`);
  }
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  if (typeof pkg.version !== "string" || !pkg.version.trim()) {
    throw new Error(`package.json at ${pkgPath} is missing a valid "version" field`);
  }
  return pkg.version.trim();
}

function parseArgs(argv) {
  const opts = {
    version: null,
    outDir: "out",
    uiDir: "dist",
    devicesDir: "devices",
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      printUsage();
      process.exit(0);
    }

    let flag = arg;
    let inlineValue = null;
    const eqIdx = arg.indexOf("=");
    if (eqIdx !== -1) {
      flag = arg.slice(0, eqIdx);
      inlineValue = arg.slice(eqIdx + 1);
    }

    const nextVal = () => {
      if (inlineValue !== null) return inlineValue;
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${flag}`);
      }
      return argv[++i];
    };

    switch (flag) {
      case "--version":
        opts.version = nextVal();
        break;
      case "--out-dir":
        opts.outDir = nextVal();
        break;
      case "--ui-dir":
        opts.uiDir = nextVal();
        break;
      case "--devices-dir":
        opts.devicesDir = nextVal();
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (!opts.version) {
    opts.version = readPackageVersion();
  }
  if (!opts.version.trim() || /[/\\:\0]/.test(opts.version)) {
    throw new Error(`Invalid version string: "${opts.version}"`);
  }
  opts.version = opts.version.trim();
  return opts;
}

/**
 * Validates archive entry names against the same path rules enforced by
 * `rust/crates/decksmith-updater/src/runtime.rs` (`validate_archive_path`).
 */
function assertSafeArchivePath(archivePath) {
  if (
    !archivePath ||
    archivePath.includes("\0") ||
    archivePath.includes("\\") ||
    archivePath.startsWith("/") ||
    archivePath.includes(":")
  ) {
    throw new Error(`Unsafe archive path: ${archivePath}`);
  }
  const segments = archivePath.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      throw new Error(`Unsafe path segment in archive path: ${archivePath}`);
    }
  }
  const root = segments[0];
  const allowed =
    root === "ui" ||
    root === "devices" ||
    (root === "manifest.json" && segments.length === 1);
  if (!allowed) {
    throw new Error(`Disallowed top-level archive path: ${archivePath}`);
  }
}

/**
 * Recursively collects all regular files under `rootDir` mapped to
 * `<prefix>/<relative-posix-path>`, sorted lexicographically.
 */
function collectUiEntries(uiDir) {
  if (!fs.existsSync(uiDir) || !fs.statSync(uiDir).isDirectory()) {
    throw new Error(
      `UI directory not found: ${uiDir}. Run "npm run ui" before packing an overlay.`,
    );
  }

  const indexHtml = path.join(uiDir, "index.html");
  if (!fs.existsSync(indexHtml) || !fs.statSync(indexHtml).isFile()) {
    throw new Error(
      `Required UI entrypoint missing: ${indexHtml}. Run "npm run ui" first.`,
    );
  }

  const results = [];

  function walk(currentDir, relSegments) {
    const dirents = fs.readdirSync(currentDir, { withFileTypes: true });
    dirents.sort((a, b) => compareAscii(a.name, b.name));

    for (const dirent of dirents) {
      const fullPath = path.join(currentDir, dirent.name);
      const lstat = fs.lstatSync(fullPath);
      if (lstat.isSymbolicLink()) {
        throw new Error(`Symlinks are not permitted in overlay bundles: ${fullPath}`);
      }
      if (lstat.isDirectory()) {
        walk(fullPath, [...relSegments, dirent.name]);
      } else if (lstat.isFile()) {
        const archivePath = ["ui", ...relSegments, dirent.name].join("/");
        assertSafeArchivePath(archivePath);
        results.push({
          name: archivePath,
          data: fs.readFileSync(fullPath),
        });
      }
    }
  }

  walk(uiDir, []);
  results.sort((a, b) => compareAscii(a.name, b.name));
  return results;
}

/**
 * Collects and validates all `*.json` files directly under `devicesDir`,
 * mapped to `devices/<filename>`, sorted lexicographically.
 */
function collectDeviceEntries(devicesDir) {
  if (!fs.existsSync(devicesDir) || !fs.statSync(devicesDir).isDirectory()) {
    throw new Error(`Devices directory not found: ${devicesDir}`);
  }

  const dirents = fs.readdirSync(devicesDir, { withFileTypes: true });
  dirents.sort((a, b) => compareAscii(a.name, b.name));

  const results = [];
  const catalogCounts = {
    razer: 0,
    mirajazz: 0,
    ulanzi: 0,
    macropads: 0,
  };

  for (const dirent of dirents) {
    if (!dirent.name.toLowerCase().endsWith(".json")) continue;

    const fullPath = path.join(devicesDir, dirent.name);
    const lstat = fs.lstatSync(fullPath);
    if (lstat.isSymbolicLink()) {
      throw new Error(`Symlinks are not permitted in overlay bundles: ${fullPath}`);
    }
    if (!lstat.isFile()) continue;

    const data = fs.readFileSync(fullPath);
    let parsed;
    try {
      parsed = JSON.parse(data.toString("utf8"));
    } catch (err) {
      throw new Error(
        `Invalid JSON in device catalog ${fullPath}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const stem = dirent.name.slice(0, -5).toLowerCase();
    if (stem in catalogCounts && parsed && Array.isArray(parsed.devices)) {
      catalogCounts[stem] = parsed.devices.length;
    }

    const archivePath = `devices/${dirent.name}`;
    assertSafeArchivePath(archivePath);
    results.push({ name: archivePath, data });
  }

  if (results.length === 0) {
    throw new Error(`No *.json device catalog files found in ${devicesDir}`);
  }

  results.sort((a, b) => compareAscii(a.name, b.name));
  return { entries: results, catalogCounts };
}

/**
 * Builds a deterministic, spec-compliant ZIP archive buffer from `{ name, data }[]`.
 */
function buildDeterministicZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    assertSafeArchivePath(entry.name);
    const nameBuf = Buffer.from(entry.name, "utf8");
    const uncompressed = entry.data;
    const compressed = zlib.deflateRawSync(uncompressed, { level: 9 });
    const checksum = crc32(uncompressed);

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(ZIP_VERSION_NEEDED, 4);
    localHeader.writeUInt16LE(ZIP_FLAG_UTF8, 6);
    localHeader.writeUInt16LE(ZIP_METHOD_DEFLATE, 8);
    localHeader.writeUInt16LE(DOS_TIME, 10);
    localHeader.writeUInt16LE(DOS_DATE, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // Extra field length

    localParts.push(localHeader, nameBuf, compressed);

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central directory signature
    centralHeader.writeUInt16LE(ZIP_VERSION_MADE_BY, 4);
    centralHeader.writeUInt16LE(ZIP_VERSION_NEEDED, 6);
    centralHeader.writeUInt16LE(ZIP_FLAG_UTF8, 8);
    centralHeader.writeUInt16LE(ZIP_METHOD_DEFLATE, 10);
    centralHeader.writeUInt16LE(DOS_TIME, 12);
    centralHeader.writeUInt16LE(DOS_DATE, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // Extra field length
    centralHeader.writeUInt16LE(0, 32); // File comment length
    centralHeader.writeUInt16LE(0, 34); // Disk number start
    centralHeader.writeUInt16LE(0, 36); // Internal file attributes
    centralHeader.writeUInt32LE(UNIX_REGULAR_FILE_ATTR, 38);
    centralHeader.writeUInt32LE(offset, 42); // Relative offset of local header

    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);

  // End of Central Directory Record (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // End of central dir signature
  eocd.writeUInt16LE(0, 4); // Number of this disk
  eocd.writeUInt16LE(0, 6); // Disk where central directory starts
  eocd.writeUInt16LE(entries.length, 8); // Total entries on this disk
  eocd.writeUInt16LE(entries.length, 10); // Total entries
  eocd.writeUInt32LE(centralDir.length, 12); // Size of central directory
  eocd.writeUInt32LE(offset, 16); // Offset of start of central directory
  eocd.writeUInt16LE(0, 20); // Comment length

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const uiDir = path.resolve(process.cwd(), opts.uiDir);
  const devicesDir = path.resolve(process.cwd(), opts.devicesDir);
  const outDir = path.resolve(process.cwd(), opts.outDir);

  const uiEntries = collectUiEntries(uiDir);
  const { entries: deviceEntries, catalogCounts } = collectDeviceEntries(devicesDir);

  const innerManifest = {
    version: opts.version,
    uiFiles: uiEntries.length,
    deviceFiles: deviceEntries.length,
    catalogCounts,
  };
  const manifestEntry = {
    name: "manifest.json",
    data: Buffer.from(`${JSON.stringify(innerManifest, null, 2)}\n`, "utf8"),
  };

  const allEntries = [...uiEntries, ...deviceEntries, manifestEntry].sort((a, b) =>
    compareAscii(a.name, b.name),
  );

  if (allEntries.length > MAX_BUNDLE_FILES) {
    throw new Error(
      `Overlay contains ${allEntries.length} files, exceeding decksmith-updater limit of ${MAX_BUNDLE_FILES}`,
    );
  }

  const totalUncompressedBytes = allEntries.reduce(
    (sum, entry) => sum + entry.data.length,
    0,
  );
  if (totalUncompressedBytes > MAX_BUNDLE_BYTES) {
    throw new Error(
      `Overlay uncompressed size (${totalUncompressedBytes} bytes) exceeds decksmith-updater limit of ${MAX_BUNDLE_BYTES} bytes`,
    );
  }

  const zipBuffer = buildDeterministicZip(allEntries);
  const sha256 = crypto.createHash("sha256").update(zipBuffer).digest("hex");

  fs.mkdirSync(outDir, { recursive: true });
  const bundleFile = `decksmith-overlay-${opts.version}.zip`;
  const bundlePath = path.join(outDir, bundleFile);
  fs.writeFileSync(bundlePath, zipBuffer);

  const overlayManifest = {
    version: opts.version,
    bundleFile,
    sha256,
    bytes: zipBuffer.length,
    fileCount: allEntries.length,
    uiFiles: uiEntries.length,
    deviceFiles: deviceEntries.length,
  };
  const manifestPath = path.join(outDir, "overlay-manifest.json");
  fs.writeFileSync(
    manifestPath,
    `${JSON.stringify(overlayManifest, null, 2)}\n`,
    "utf8",
  );

  const relBundle = path.relative(process.cwd(), bundlePath) || bundlePath;
  const relManifest = path.relative(process.cwd(), manifestPath) || manifestPath;
  console.log(
    [
      `Packed Decksmith overlay v${opts.version}`,
      `  bundle:   ${relBundle} (${zipBuffer.length} bytes, ${allEntries.length} files: ${uiEntries.length} ui, ${deviceEntries.length} devices, 1 manifest)`,
      `  manifest: ${relManifest}`,
      `  sha256:   ${sha256}`,
    ].join("\n"),
  );
}

try {
  main();
} catch (err) {
  console.error(`pack-overlay error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
