#!/usr/bin/env node
/**
 * Builds Release binaries (WinForms + Rust) and updates the local Decksmith
 * installation without ever modifying user profiles in %LOCALAPPDATA%\Decksmith.
 *
 * Usage:
 *   npm run install:local            # rebuild & update local install (relaunch if it was running)
 *   npm run install:local -- --launch       # rebuild, update, and launch Decksmith.exe
 *   npm run install:local -- --launch=rust  # rebuild, update, and launch decksmith-ui.exe
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const args = process.argv.slice(2);

if (process.platform !== "win32") {
  console.error("install:local is for Windows installs. On Linux/macOS see packaging/linux/README.md.");
  process.exit(1);
}

const localAppData =
  process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
const installDir = path.join(localAppData, "Programs", "Decksmith");
const launchArg = args.find((a) => a === "--launch" || a.startsWith("--launch="));

function runChecked(cmd, cmdArgs) {
  const executable =
    process.platform === "win32" && cmd === "npm"
      ? "cmd.exe"
      : cmd;
  const finalArgs =
    process.platform === "win32" && cmd === "npm"
      ? ["/d", "/s", "/c", "npm", ...cmdArgs]
      : cmdArgs;
  const res = spawnSync(executable, finalArgs, {
    cwd: repoRoot,
    stdio: "inherit",
  });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

function isRunning(imageName) {
  const res = spawnSync("tasklist", ["/FI", `IMAGENAME eq ${imageName}`, "/NH"], {
    encoding: "utf8",
  });
  return res.stdout.toLowerCase().includes(imageName.toLowerCase());
}

console.log("1/4 Building UI + Release Decksmith.exe...");
runChecked("npm", ["run", "build"]);

console.log("2/4 Building Release Rust binaries (decksmithd + decksmith-ui)...");
runChecked("cargo", ["build", "--manifest-path", "rust/Cargo.toml", "--release"]);

const desktopWasRunning = isRunning("Decksmith.exe");
const rustUiWasRunning = isRunning("decksmith-ui.exe");
const daemonWasRunning = isRunning("decksmithd.exe");

console.log("3/4 Updating local install (user profiles untouched)...");
if (daemonWasRunning) {
  const daemonBin = path.join(installDir, "decksmithd.exe");
  if (fs.existsSync(daemonBin)) {
    spawnSync(daemonBin, ["--client", "shutdown"], { stdio: "ignore" });
  }
}
for (const proc of ["Decksmith.exe", "decksmith-ui.exe", "decksmithd.exe"]) {
  if (isRunning(proc)) {
    spawnSync("taskkill", ["/IM", proc, "/F"], { stdio: "ignore" });
  }
}

fs.mkdirSync(installDir, { recursive: true });
const robo = spawnSync(
  "robocopy",
  [path.join(repoRoot, "out", "Decksmith"), installDir, "/MIR", "/NFL", "/NDL", "/NJH", "/NJS", "/NC", "/NS"],
  { stdio: "inherit" },
);
if ((robo.status ?? 16) >= 8) {
  console.error(`robocopy failed with exit code ${robo.status}`);
  process.exit(1);
}

for (const bin of ["decksmithd.exe", "decksmith-ui.exe"]) {
  const src = path.join(repoRoot, "rust", "target", "release", bin);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(installDir, bin));
  }
}

console.log(`4/4 Updated ${installDir}`);

const shouldLaunchRust = launchArg === "--launch=rust" || (!launchArg && rustUiWasRunning);
const shouldLaunchDesktop =
  (launchArg && launchArg !== "--launch=rust") || (!launchArg && desktopWasRunning);

if (shouldLaunchRust) {
  console.log("Relaunching decksmith-ui.exe...");
  const child = spawn(path.join(installDir, "decksmith-ui.exe"), [], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
} else if (shouldLaunchDesktop) {
  console.log("Relaunching Decksmith.exe...");
  const child = spawn(path.join(installDir, "Decksmith.exe"), [], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
} else if (daemonWasRunning) {
  console.log("Relaunching decksmithd.exe...");
  const child = spawn(path.join(installDir, "decksmithd.exe"), [], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
}
