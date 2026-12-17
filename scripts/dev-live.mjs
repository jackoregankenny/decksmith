#!/usr/bin/env node
/**
 * Live dogfooding watcher for Decksmith.
 *
 * Watches `ui/` and `devices/` so you can keep Decksmith running live on your
 * desk (either the Windows tray app `Decksmith.exe` or the Rust `decksmithd` +
 * `decksmith-ui` stack) and see every UI/catalog edit apply in ~1 second
 * without restarting, disconnecting your mouse/light/deck, or touching profiles.
 *
 * Usage:
 *   npm run dev:live                 # watch ui/ & devices/, hot-push to live app
 *   npm run dev:live -- --once       # single build + hot-push, then exit
 *   npm run dev:live -- --launch     # also launch Decksmith.exe if not running
 *   npm run dev:live -- --launch=rust # launch decksmithd + decksmith-ui if not running
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const args = process.argv.slice(2);

const once = args.includes("--once");
const launchArg = args.find((a) => a === "--launch" || a.startsWith("--launch="));
const launchMode =
  launchArg === "--launch=rust"
    ? "rust"
    : launchArg
      ? "desktop"
      : null;

function defaultInstallDir() {
  if (process.platform === "win32") {
    const localAppData =
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(localAppData, "Programs", "Decksmith");
  }
  return path.join(os.homedir(), ".local", "bin");
}

const installDir = defaultInstallDir();

function stamp() {
  return new Date().toTimeString().slice(0, 8);
}

function findDaemonBinary() {
  const exe = process.platform === "win32" ? "decksmithd.exe" : "decksmithd";
  const candidates = [
    path.join(repoRoot, "rust", "target", "release", exe),
    path.join(repoRoot, "rust", "target", "debug", exe),
    path.join(installDir, exe),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

function findRustUiBinary() {
  const exe = process.platform === "win32" ? "decksmith-ui.exe" : "decksmith-ui";
  const candidates = [
    path.join(repoRoot, "rust", "target", "release", exe),
    path.join(repoRoot, "rust", "target", "debug", exe),
    path.join(installDir, exe),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

function copyDirClean(src, dst, preserveNames = new Set()) {
  fs.mkdirSync(dst, { recursive: true });
  const srcEntries = new Set(fs.readdirSync(src));
  for (const name of fs.readdirSync(dst)) {
    if (preserveNames.has(name) || srcEntries.has(name)) continue;
    fs.rmSync(path.join(dst, name), { recursive: true, force: true });
  }
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirClean(from, to);
    } else if (entry.isFile()) {
      fs.copyFileSync(from, to);
    }
  }
}

function buildUi() {
  const viteBin = path.join(repoRoot, "node_modules", "vite", "bin", "vite.js");
  if (fs.existsSync(viteBin)) {
    return spawnSync(process.execPath, [viteBin, "build"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
  }
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  return spawnSync(npmCmd, ["run", "ui"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
}

let cycle = 0;

function buildAndPush(reason) {
  const started = Date.now();
  cycle += 1;
  const tag = `dev-${String(cycle).padStart(3, "0")}-${Date.now().toString(36).slice(-4)}`;

  console.log(`[${stamp()}] Building (${reason})...`);
  const build = buildUi();
  if (build.status !== 0) {
    console.error(`[${stamp()}] vite build failed:\n${build.stderr || build.stdout}`);
    return false;
  }

  const targets = [];

  // 1. Pack deterministic overlay & hot-apply to running decksmithd (zero restart).
  const daemonBin = findDaemonBinary();
  if (daemonBin) {
    const ping = spawnSync(daemonBin, ["--client", "ping"], { encoding: "utf8" });
    if (ping.status === 0) {
      const pack = spawnSync(
        process.execPath,
        [path.join(repoRoot, "scripts", "pack-overlay.mjs"), "--version", tag],
        { cwd: repoRoot, encoding: "utf8" },
      );
      if (pack.status === 0) {
        const manifest = JSON.parse(
          fs.readFileSync(path.join(repoRoot, "out", "overlay-manifest.json"), "utf8"),
        );
        const bundlePath = path.join(repoRoot, "out", manifest.bundleFile);
        const apply = spawnSync(
          daemonBin,
          ["--apply-overlay", bundlePath, "--sha256", manifest.sha256, "--version", tag],
          { encoding: "utf8" },
        );
        if (apply.status === 0) {
          try {
            const parsed = JSON.parse(apply.stdout);
            targets.push(`decksmithd:${parsed.runtime?.activeSlot ?? "updated"}`);
          } catch {
            targets.push("decksmithd:updated");
          }
        } else {
          console.error(`[${stamp()}] decksmithd overlay apply failed: ${apply.stderr || apply.stdout}`);
        }
      }
    }
  }

  // 2. Sync dist/ + devices/*.json into local Windows install & trigger live WebView reload.
  const desktopExe = path.join(installDir, "Decksmith.exe");
  if (process.platform === "win32" && fs.existsSync(desktopExe)) {
    const wwwroot = path.join(installDir, "wwwroot");
    const devDst = path.join(installDir, "devices");
    copyDirClean(path.join(repoRoot, "dist"), wwwroot, new Set([".hotreload"]));
    fs.mkdirSync(devDst, { recursive: true });
    for (const file of fs.readdirSync(path.join(repoRoot, "devices"))) {
      if (file.endsWith(".json")) {
        fs.copyFileSync(
          path.join(repoRoot, "devices", file),
          path.join(devDst, file),
        );
      }
    }
    fs.writeFileSync(path.join(wwwroot, ".hotreload"), `${tag}\n`, "utf8");
    targets.push("Decksmith.exe:hot-reload");
  }

  const elapsed = Date.now() - started;
  const summary = targets.length > 0 ? targets.join(", ") : "dist built (no live target found)";
  console.log(`[${stamp()}] Live updated in ${elapsed}ms -> ${summary}`);
  return true;
}

function maybeLaunch() {
  if (!launchMode) return;
  if (launchMode === "rust") {
    const uiBin = findRustUiBinary();
    if (!uiBin) {
      console.error("decksmith-ui binary not found. Run `npm run install:local` first.");
      return;
    }
    console.log(`[${stamp()}] Launching ${path.basename(uiBin)} (auto-starts decksmithd)...`);
    const child = spawn(uiBin, [], { detached: true, stdio: "ignore" });
    child.unref();
    return;
  }
  const desktopExe = path.join(installDir, "Decksmith.exe");
  if (fs.existsSync(desktopExe)) {
    console.log(`[${stamp()}] Launching Decksmith.exe...`);
    const child = spawn(desktopExe, [], { detached: true, stdio: "ignore" });
    child.unref();
  } else {
    console.error(`Decksmith.exe not found at ${desktopExe}. Run \`npm run install:local\` first.`);
  }
}

buildAndPush("initial");
maybeLaunch();

if (once) {
  process.exit(0);
}

console.log(`[${stamp()}] Watching ui/ and devices/ for live changes (Ctrl+C to stop)...`);

let timer = null;
let busy = false;
let pendingReason = null;

function schedule(reason) {
  pendingReason = reason;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    if (busy) return;
    busy = true;
    try {
      while (pendingReason) {
        const next = pendingReason;
        pendingReason = null;
        buildAndPush(next);
      }
    } finally {
      busy = false;
    }
  }, 220);
}

for (const dir of ["ui", "devices"]) {
  const full = path.join(repoRoot, dir);
  if (!fs.existsSync(full)) continue;
  fs.watch(full, { recursive: true }, (_event, filename) => {
    if (!filename) return;
    if (filename.endsWith(".test.ts")) return;
    schedule(`${dir}/${filename}`);
  });
}
