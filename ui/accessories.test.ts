import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blank,
  configSchema,
  importLayout,
  moveKey,
  plan,
  route,
  starter,
  validStep,
} from "./model";
import { readout, type Snapshot } from "./Widgets";

const midi = { type: "cc" as const, number: 17, channel: 1 };
test("a light fader covers each range and preserves stored values", () => {
  for (const [value, low, high] of [
    ["brightness:60", "brightness:1", "brightness:100"],
    ["temperature:4500", "temperature:2900", "temperature:7000"],
  ]) {
    const page = starter().pages[0];
    const key = (page.keys[1] = {
      ...blank(),
      midi,
      steps: [{ kind: "light", value }],
    });
    const levels = new Map();
    for (const n of [0, 10, 90, 127]) {
      const input = { ...midi, value: n };
      assert.equal(route(page, input, levels), 1);
      const result = plan(key, input, [page]);
      assert(result.valid);
      if (n === 0 || n === 127)
        assert.equal(result.steps[0].value, n === 0 ? low : high);
      assert.equal(key.steps[0].value, value);
    }
  }
});
test("sequences with lights and DPI keep fixed values and trigger only on the rising edge", () => {
  const page = starter().pages[0];
  page.keys[1] = {
    ...blank(),
    midi,
    steps: [
      { kind: "light", value: "temperature:4900" },
      { kind: "dpi", value: "1600" },
    ],
  };
  const levels = new Map();
  assert.deepEqual(
    [0, 64, 65, 0, 99].map((value) => route(page, { ...midi, value }, levels)),
    [-1, 1, -1, -1, 1],
  );
  assert.equal(
    plan(page.keys[1], { ...midi, value: 127 }, [page]).summary,
    "Set temperature to 4900 K → Set mouse to 1600 DPI",
  );
});
test("only supported accessory values survive validation, no actions or readings travel in shared layouts", () => {
  for (const value of [
    "off ",
    "brightness:0",
    "brightness:010",
    "temperature:7001",
    "temperature:2899",
    "constructor",
    "http://192.168.1.5",
  ])
    assert(!validStep({ kind: "light", value }, []));
  for (const value of ["0800", "50", "40000", "800 ", "800.0"])
    assert(!validStep({ kind: "dpi", value }, []));
  for (const value of ["400", "1050", "3200", "25600", "35000"])
    assert(validStep({ kind: "dpi", value }, []));
  const config = starter();
  config.pages[0].keys[0] = {
    ...blank(),
    widget: "battery",
    steps: [
      { kind: "dpi", value: "800" },
      { kind: "light", value: "on" },
    ],
  };
  const parsed = configSchema.parse(config);
  assert.deepEqual(parsed, config);
  const imported = importLayout(parsed.pages[0]);
  assert.deepEqual(imported.keys[0].steps, []);
  assert.equal(imported.keys[0].widget, undefined);
});
test("mouse mappings that follow the page stay at the same position after a swap", () => {
  const config = starter();
  const b = config.bindings![0];
  b.followPage = true;
  const next = moveKey(
    configSchema.parse(config),
    config.pages.find((p) => p.id === b.page)!,
    b.index,
    13,
  );
  assert.equal(next.bindings![0].index, b.index);
});
test("LCDs distinguish offline, unavailable, zero, off, and live readings", () => {
  const snapshot: Snapshot = {
    cpu: null,
    ram: null,
    muted: null,
    volume: null,
    micMuted: null,
    app: null,
    mouse: { battery: 0, dpi: null, canSetDpi: false },
    light: { address: "", on: false, brightness: 32, kelvin: 4100 },
  };
  assert.equal(readout("battery").value, "Offline");
  assert.equal(readout("battery", snapshot).value, "0%");
  assert.equal(readout("dpi", snapshot).value, "N/A");
  assert.equal(readout("light", snapshot).value, "Off");
  snapshot.light!.on = true;
  assert.equal(readout("light", snapshot).detail, "4100 K");
});
