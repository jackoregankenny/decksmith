import assert from "node:assert/strict";
import { test } from "node:test";
import { appPage } from "./Profiles";
import { type Config, configSchema, starter } from "./model";

const config: Config = {
  ...starter(),
  followApps: true,
  profiles: [
    { app: "Code.exe", page: "media" },
    { app: "Code - Insiders.exe", page: "everyday" },
  ],
};

test("app rules require explicit opt-in and an active app", () => {
  for (const followApps of [undefined, false])
    assert.equal(appPage({ ...config, followApps }, "Code.exe"), null);
  assert.equal(appPage({ ...config, profiles: undefined }, "Code.exe"), null);
  assert.equal(appPage(config, null), null);
  assert.equal(appPage(config, ""), null);
});

test("matches complete executable names case-insensitively, preserving the manual page", () => {
  assert.equal(appPage(config, "CODE.EXE"), "media");
  assert.equal(appPage(config, "code - insiders.exe"), "everyday");
  for (const name of ["cod.exe", "AnotherCode.exe", "Code", "Code.exe.bak"])
    assert.equal(appPage(config, name), null);
  assert.equal(config.active, "everyday");
});

test("missing page references defer to manual selection", () => {
  const pages = config.pages.filter((p) => p.id !== "media");
  assert.equal(appPage({ ...config, pages }, "Code.exe"), null);
});

test("rejects paths, arguments and invalid file names when saving and matching", () => {
  for (const app of [
    "C:\\apps\\Code.exe",
    "apps/Code.exe",
    "Code.exe --help",
    "Code*exe",
    "Code\n.exe",
    ".exe",
    "a".repeat(97) + ".exe",
  ]) {
    const unsafe = { ...config, profiles: [{ app, page: "media" }] };
    assert.equal(configSchema.safeParse(unsafe).success, false, app);
    assert.equal(appPage(unsafe, app), null, app);
  }
});

test("configuration accepts at most 50 app rules", () => {
  const profiles = Array.from({ length: 50 }, (_, i) => ({
    app: String(i) + ".exe",
    page: "media",
  }));
  assert.equal(configSchema.safeParse({ ...config, profiles }).success, true);
  profiles.push({ app: "Code.exe", page: "media" });
  assert.equal(configSchema.safeParse({ ...config, profiles }).success, false);
});
