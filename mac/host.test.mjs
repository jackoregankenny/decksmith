import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { randomUUID } from "node:crypto";
import { Simulator, dockPaths, runningPaths } from "./host.mjs";
import { starter, importLayout } from "./dist/model.mjs";

const pinned =
  ' "_CFURLString" = "file:///Applications/A%20B.app/";\n "_CFURLString" = "https://invalid";\n "_CFURLString" = "file://remote/example.app";';
const running =
  "/Applications/A B.app/Contents/MacOS/A B\n/Applications/Editor.app/Contents/MacOS/Editor\n/Applications/Editor.app/Contents/Helpers/Helper.app/Contents/MacOS/Helper\n/usr/bin/tool";
const request = randomUUID();
function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), "decksmith-mac-"));
  t.after(() => {
    for (const name of readdirSync(directory))
      unlinkSync(join(directory, name));
    rmdirSync(directory);
  });
  const create = () =>
    new Simulator(directory, {
      stat: (path) => ({
        isFile: () => path.endsWith(".txt"),
        isDirectory: () => !path.endsWith(".txt"),
      }),
      icon: async () => "data:image/png;base64,AA==",
      apps: async () => ({ pinned, running }),
      browse: async (folder) => (folder ? ["/Users/example/Projects"] : []),
    });
  return { create, directory };
}

test("Dock and process parsing keeps local app bundles and excludes nested helpers", () => {
  assert.deepEqual(dockPaths(pinned), ["/Applications/A B.app"]);
  assert.deepEqual(runningPaths(running), [
    "/Applications/A B.app",
    "/Applications/Editor.app",
  ]);
});

test("a shelf entry is temporary until explicitly assigned", async (t) => {
  const { create, directory } = setup(t);
  const host = create();
  assert.deepEqual(await host.receive({ type: "init" }), {
    type: "load",
    data: null,
    smoke: false,
  });
  const shelf = await host.receive({ type: "shelf" });
  assert.deepEqual(
    shelf.items.map((i) => [i.name, i.source]),
    [
      ["A B", "pinned"],
      ["Editor", "running"],
    ],
  );
  assert.equal(shelf.items[0].path, undefined);
  assert.deepEqual(readdirSync(directory), []);
  const chosen = await host.receive({
    type: "fromShelf",
    id: shelf.items[0].id,
    request,
  });
  assert.equal(chosen.items[0].path, "/Applications/A B.app");
  assert.notEqual(chosen.items[0].id, shelf.items[0].id);
  await host.receive({ type: "shelf" });
  assert.equal(
    (await host.receive({ type: "fromShelf", id: shelf.items[0].id, request }))
      .items.length,
    0,
  );
});

test("fixture paths, folder picker, cancellation and persisted target lookup", async (t) => {
  const { create } = setup(t);
  const host = create();
  await host.receive({ type: "init" });
  const drop = await host.receive({ type: "drop", request }, [
    "/Applications/A B.app/",
    "/Users/example/Projects",
    "/Users/example/Ideas.txt",
  ]);
  assert.equal(drop.request, request);
  assert.deepEqual(
    drop.items.map((i) => i.kind),
    ["app", "folder", "file"],
  );
  const userFolder = await host.receive({
    type: "browse",
    folder: true,
    request,
  });
  assert.equal(userFolder.items[0].id, drop.items[1].id);
  assert.deepEqual(
    (await host.receive({ type: "browse", folder: false, request })).items,
    [],
  );
  const config = starter();
  const { id } = drop.items[0];
  config.pages[0].keys[0].targetId = id;
  config.pages[0].keys[0].steps = [{ kind: "local", value: id }];
  assert.equal((await host.receive({ type: "save", config })).type, "saved");
  const reopened = create();
  const { data } = await reopened.receive({ type: "init" });
  assert.deepEqual(JSON.parse(data), config);
  assert.ok(!data.includes("/Applications/"));
  assert.deepEqual(
    (await reopened.receive({ type: "lookup", ids: [id] })).items,
    [drop.items[0]],
  );
  const shared = importLayout(config.pages[0]);
  assert.ok(shared.keys.every((key) => !key.targetId && !key.steps.length));
});

test("cannot supply arbitrary paths, execute or overwrite unreadable pages", async (t) => {
  const { create, directory } = setup(t);
  const host = create();
  await host.receive({ type: "init" });
  const spoof = await host.receive({
    type: "drop",
    request,
    files: ["/path.txt"],
    paths: ["/path.txt"],
  });
  assert.ok(spoof.errors.length);
  const tooMany = await host.receive(
    { type: "drop", request },
    Array(16).fill("/file.txt"),
  );
  assert.equal(tooMany.items.length, 0);
  for (const type of ["arm", "execute", "deck", "midi", "image"])
    assert.equal(await host.receive({ type, request }), undefined);
  assert.deepEqual(readdirSync(directory), []);
  assert.equal(
    (await host.receive({ type: "save", config: { pages: [] } })).type,
    "storageError",
  );
  const path = join(directory, "pages.json");
  writeFileSync(path, "invalid");
  const next = create();
  assert.equal((await next.receive({ type: "init" })).type, "storageError");
  await next.receive({ type: "save", config: starter() });
  assert.equal(readFileSync(path, "utf8"), "invalid");
});

test("sandbox preload uses native File resolution and delivers only payloads to subscribers", () => {
  const messages = [];
  let bridge, reply;
  const nativeFile = {};
  const mock = {
    contextBridge: {
      exposeInMainWorld: (key, value) => {
        assert.equal(key, "decksmithMac");
        bridge = value;
      },
    },
    ipcRenderer: {
      on: (_, fn) => {
        reply = fn;
      },
      send: (...args) => messages.push(args),
    },
    webUtils: {
      getPathForFile: (file) => (file === nativeFile ? "/file.txt" : ""),
    },
  };
  runInNewContext(
    readFileSync(new URL("./preload.cjs", import.meta.url), "utf8"),
    { require: () => mock },
  );
  bridge.postMessage({ type: "drop", paths: ["/bad"] });
  bridge.postMessage({ type: "execute" });
  assert.equal(messages.length, 0);
  bridge.postMessageWithAdditionalObjects({ type: "drop", request }, [
    nativeFile,
  ]);
  assert.equal(messages[0][2][0], "/file.txt");
  let received;
  const stop = bridge.addEventListener("message", (event) => {
    received = event;
  });
  reply({ privileged: true }, { type: "saved" });
  stop();
  reply({ privileged: true }, { type: "other" });
  assert.deepEqual(Object.keys(received), ["data"]);
  assert.equal(received.data.type, "saved");
});
