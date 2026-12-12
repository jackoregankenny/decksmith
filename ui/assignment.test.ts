import assert from "node:assert/strict";
import { test } from "node:test";
import {
  labelFor,
  linkFace,
  localFace,
  place,
  setLocalStep,
} from "./assignment";
import {
  importLayout,
  newPage,
  plan,
  starter,
  type LocalTarget,
} from "./model";

const app: LocalTarget = {
  name: "Studio",
  kind: "app",
  id: "f".repeat(32),
  path: "C:/Apps/Studio.exe",
  icon: null,
};
const folder: LocalTarget = {
  name: "Projects",
  kind: "folder",
  id: "0".repeat(32),
  path: "C:/Projects",
  icon: null,
};
const targets = { [app.id]: app, [folder.id]: folder };
test("a local action previews only a registered target and exports no identifier or path", () => {
  const face = localFace(app);
  const page = newPage("Studio");
  page.keys[0] = face;
  const press = { type: "key", index: 0 } as const;
  assert.equal(
    plan(face, press, [page], targets).summary,
    "Launch C:/Apps/Studio.exe",
  );
  assert.ok(!plan(face, press, [page]).valid);
  assert.equal(
    plan(localFace(folder), press, [page], targets).summary,
    "Open C:/Projects",
  );
  const copy = importLayout(page);
  assert.equal(copy.keys[0].label, "Studio");
  assert.deepEqual(copy.keys[0].steps, []);
  assert.equal(copy.keys[0].targetId, undefined);
  assert.ok(!JSON.stringify(copy).includes("C:/"));
});
test("bulk drops wrap and skip assigned keys, even when the page is nearly full", () => {
  const page = starter().pages[0];
  const batch = [localFace(app), localFace(folder), localFace(app)];
  const keep = place(page, 12, batch, true);
  assert.deepEqual(keep.slots, [14]);
  assert.equal(keep.skipped, 2);
  assert.equal(keep.page.keys[12], page.keys[12]);
  const replace = place(page, 12, batch);
  assert.deepEqual(replace.slots, [12, 14]);
  assert.equal(replace.page.keys[13], page.keys[13]);
  assert.equal(replace.skipped, 1);
  assert.equal(page.keys[12].label, "Undo");
  assert.deepEqual(place(newPage("Blank"), 14, batch).slots, [14, 0, 1]);
});
test("retargeting a single step leaves other steps and MIDI bindings alone", () => {
  const face = starter().pages[0].keys[4];
  const edited = setLocalStep(face, 2, localFace(app));
  assert.deepEqual(edited.steps.slice(0, 2), face.steps.slice(0, 2));
  assert.equal(edited.label, face.label);
  assert.equal(edited.steps[2].value, app.id);
  const original = { ...localFace(app), midi: starter().pages[1].keys[3].midi };
  const changed = setLocalStep(original, 0, localFace(folder));
  assert.equal(changed.targetId, folder.id);
  assert.equal(changed.midi, original.midi);
});
test("links accept HTTP(S) only, never raw shell paths or commands", () => {
  assert.equal(
    linkFace("# Firefox\r\nhttps://www.example.org/news\r\n")?.label,
    "example.org",
  );
  for (const text of [
    "file:///C:/Users",
    "C:/Apps/Studio.exe",
    "javascript:alert(1)",
    "shell:startup",
    "https://u:p@host/",
    "notepad.exe",
    "https://x/" + "a".repeat(1024),
  ])
    assert.equal(linkFace(text), undefined);
});
test("labels truncate without splitting UTF-16 characters", () => {
  assert.equal(labelFor("1234567890123456🚲 Project"), "1234567890123456…");
});
