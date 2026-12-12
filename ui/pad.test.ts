import { test } from "node:test";
import assert from "node:assert/strict";
import { configSchema, moveKey, starter } from "./model";
import {
  capture,
  copyable,
  layout,
  logicalControl,
  macroDevice,
  sourceControl,
  withVirtualPad,
  type Pad,
} from "./pad";

function fixture(): Pad {
  return {
    device: "keyboard",
    name: "Test pad",
    inputs: layout.map((_, i) => ({
      name: "F" + (13 + i),
      control: "sc-00" + (100 + i).toString(16),
    })),
  };
}

test("upgrading adds only simulator bindings and follows moved media actions", () => {
  const old = starter();
  const c = withVirtualPad(moveKey(old, old.pages[1], 2, 8));
  assert.deepEqual(c.bindings!.slice(0, 3), old.bindings);
  assert.equal(c.bindings!.filter((b) => b.device === macroDevice).length, 6);
  assert.equal(c.bindings!.find((b) => b.control === "pad-right")?.index, 8);
  assert.deepEqual(
    withVirtualPad(configSchema.parse({ ...c, bindings: [] })).bindings,
    [],
  );
});
test("all six physical positions round trip including HID media turns", () => {
  const p = fixture();
  p.inputs[4] = { control: "cc-00ea", name: "Volume down" };
  p.inputs[5] = { control: "cc-00e9", name: "Volume up" };
  const c = configSchema.parse({ ...withVirtualPad(starter()), pads: [p] });
  layout.forEach(({ id }, i) => {
    const raw = sourceControl(id, c.pads![0]);
    assert.equal(raw, p.inputs[i]?.control);
    assert.equal(logicalControl(raw!, p), id);
  });
  assert.equal(logicalControl("sc-0001", p), "sc-0001");
  assert.deepEqual(
    copyable(c, p).map((b) => b.name),
    ["Key 1", "Key 2", "Key 3", "Dial click"],
  );
});
test("unassigned controls are inert and duplicate signals cannot overwrite bindings", () => {
  const p = fixture();
  p.inputs[0] = null;
  assert.equal(sourceControl("pad-key1", p), undefined);
  const taken = p.inputs[2]!;
  assert.match(capture(p, 0, taken, []).error!, /Key 3/);
  assert.equal(p.inputs[0], null);
  assert.ok(
    !configSchema.safeParse({
      ...starter(),
      pads: [{ ...p, inputs: [taken, ...p.inputs.slice(1)] }],
    }).success,
  );
  const input = { control: "sc-0040", name: "F6" };
  const direct = {
    ...starter().bindings![0],
    device: p.device,
    control: input.control,
  };
  assert.ok(capture(p, 0, input, [direct]).error);
  assert.ok(capture(p, 0, input, [{ ...direct, device: "other" }]).pad);
});
