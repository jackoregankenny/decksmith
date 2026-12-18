import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blank,
  configSchema,
  defaultDeskProfiles,
  describeStep,
  deskProfileSchema,
  importLayout,
  mouseBindingSchema,
  moveKey,
  plan,
  route,
  starter,
  swap,
  validHotkey,
  validStep,
  type Input,
} from "./model";

test("starter pages round trip and every configured key is usable", () => {
  const c = starter();
  assert.deepEqual(configSchema.parse(JSON.parse(JSON.stringify(c))), c);
  for (const p of c.pages) {
    assert.equal(p.keys.length, 15);
    for (const k of p.keys)
      if (k.steps.length)
        assert.ok(plan(k, { type: "key", index: 0 }, c.pages).valid);
  }
});
test("controller links follow both swapped keys, layer references stay intact", () => {
  const c = starter(),
    next = moveKey(c, c.pages[0], 6, 8);
  assert.deepEqual(
    next.bindings?.map((b) => b.index),
    [8, 0, 6],
  );
  assert.equal(next.pages[0].keys[8].label, "Play / Pause");
  assert.deepEqual(moveKey(next, next.pages[0], 6, 8), c);
});
test("old profiles load and visual imports cannot enable a live widget or controller", () => {
  const c = starter();
  delete c.bindings;
  assert.deepEqual(configSchema.parse(c), c);
  const p = importLayout({ ...c.pages[3], bindings: starter().bindings });
  assert.ok(p.keys.every((k) => !k.widget && !k.steps.length));
  assert.ok(!("bindings" in p));
});
test("drag swaps all data and MIDI follows the new slot", () => {
  const p = starter().pages[1],
    next = swap(p, 3, 14);
  assert.equal(next.keys[14], p.keys[3]);
  assert.equal(next.keys[3], p.keys[14]);
  assert.equal(
    route(next, { type: "cc", channel: 1, number: 7, value: 40 }, new Map()),
    14,
  );
});
test("notes match channel, number, and nonzero velocity", () => {
  const page = starter().pages[1];
  const match = (number: number, channel: number, value: number) =>
    route(page, { type: "note", number, channel, value }, new Map());
  assert.equal(match(60, 1, 127), 6);
  assert.equal(match(60, 1, 0), -1);
  assert.equal(match(60, 2, 127), -1);
  assert.equal(match(61, 1, 127), -1);
});
test("continuous CC spans the range, key press retains its fixed level", () => {
  const c = starter(),
    page = c.pages[1],
    levels = new Map();
  for (const [value, want] of [
    [0, "0"],
    [64, "50"],
    [127, "100"],
    [1, "1"],
  ] as const) {
    const event: Input = { type: "cc", number: 7, channel: 1, value };
    assert.equal(route(page, event, levels), 3);
    assert.equal(plan(page.keys[3], event, c.pages).steps[0].value, want);
  }
  assert.equal(
    plan(page.keys[3], { type: "key", index: 3 }, c.pages).steps[0].value,
    "50",
  );
});
test("CC triggers discrete actions only on rising edges", () => {
  const p = starter().pages[1],
    levels = new Map();
  p.keys[3].steps = [{ kind: "app", value: "Notepad" }];
  assert.deepEqual(
    [12, 64, 127, 120, 0, 65].map((value) =>
      route(p, { type: "cc", number: 7, channel: 1, value }, levels),
    ),
    [-1, 3, -1, -1, -1, 3],
  );
});
test("duplicate MIDI bindings, invalid active page and bad key count are rejected", () => {
  const c = starter();
  c.pages[1].keys[5].midi = c.pages[1].keys[3].midi;
  assert.equal(configSchema.safeParse(c).success, false);
  assert.equal(
    configSchema.safeParse({ ...starter(), active: "unknown" }).success,
    false,
  );
  const broken = starter();
  broken.pages[0].keys.pop();
  assert.equal(configSchema.safeParse(broken).success, false);
});
test("layout import gives a new id and strips actions, triggers and unknown fields", () => {
  const p = starter().pages[1];
  const incoming = JSON.parse(JSON.stringify(p));
  incoming.keys[3].steps = [
    { kind: "hotkey", value: "Win+R" },
    { kind: "app", value: "untrusted.exe" },
  ];
  incoming.keys[3].extra = "executable";
  const result = importLayout(incoming);
  assert.notEqual(result.id, p.id);
  assert.ok(result.keys.every((k) => !k.midi && k.steps.length === 0));
  assert.equal(result.keys[3].label, "Level");
  assert.ok(!("extra" in result.keys[3]));
  incoming.keys[3].color = "url(https://bad.example)";
  assert.throws(() => importLayout(incoming));
});
test("bad step invalidates the whole sequence, including a deleted page", () => {
  const c = starter(),
    key = c.pages[0].keys[4];
  const input: Input = { type: "key", index: 4 };
  assert.equal(
    plan(key, input, c.pages).summary,
    "Win+D → Wait 500 ms → Launch Notepad",
  );
  key.steps.push({ kind: "page", value: "lost" });
  assert.equal(plan(key, input, c.pages).valid, false);
  assert.equal(plan(key, input, c.pages).summary, "Check step 4 · Switch page");
});
test("reject arbitrary commands and ambiguous shortcuts", () => {
  for (const value of [
    "file:///abc",
    "javascript:alert(1)",
    "https://u:p@example.org",
    "https://x/ a",
  ])
    assert.ok(!validStep({ kind: "url", value }, []));
  assert.ok(!validStep({ kind: "app", value: "cmd.exe" }, []));
  for (const text of ["Ctrl+Ctrl+C", "Win+", "Ctrl+Q+R", "Alt+Tab+Enter"])
    assert.ok(!validHotkey(text));
  assert.ok(validHotkey("Ctrl+Shift+F12"));
});
test("deskProfiles parse, validate, and default cleanly", () => {
  const c = starter();
  const defaults = defaultDeskProfiles(c.pages);
  assert.equal(defaults.length, 3);
  assert.deepEqual(
    defaults.map((d) => d.id),
    ["work", "gaming", "call"],
  );
  assert.deepEqual(
    defaults.map((d) => d.pageId),
    ["everyday", "work", "media"],
  );
  for (const profile of defaults) {
    assert.deepEqual(deskProfileSchema.parse(profile), profile);
  }
  const withDesk = {
    ...c,
    deskProfiles: [
      ...defaults,
      {
        id: "focus-edit",
        name: "Focus Edit",
        pageId: "work",
        mouseProfile: 3,
        mouseDpi: 1200,
        light: { on: true, brightness: 45, kelvin: 5000 },
        app: "Resolve.exe",
      },
    ],
    activeDeskProfile: "focus-edit",
  };
  assert.deepEqual(configSchema.parse(withDesk), withDesk);
  // Falls back to first page when preferred starter ids are absent
  const customOnly = [c.pages[3]];
  assert.deepEqual(
    defaultDeskProfiles(customOnly).map((d) => d.pageId),
    ["system", "system", "system"],
  );
});
test("deskProfiles reject invalid fields and enforce limits while preserving legacy configs", () => {
  const legacy = starter();
  assert.equal("deskProfiles" in legacy, false);
  assert.equal("activeDeskProfile" in legacy, false);
  assert.deepEqual(configSchema.parse(legacy), legacy);

  const badProfiles = [
    { id: "BAD ID!", name: "Work" },
    { id: "empty-name", name: "   " },
    { id: "bad-mp", name: "Bad", mouseProfile: 6 },
    { id: "bad-dpi", name: "Bad", mouseDpi: 50 },
    { id: "bad-kelvin", name: "Bad", light: { on: true, kelvin: 1000 } },
    { id: "bad-bright", name: "Bad", light: { on: true, brightness: 0 } },
    { id: "bad-app", name: "Bad", app: "C:\\bad\\app.exe" },
  ];
  for (const bad of badProfiles) {
    assert.equal(deskProfileSchema.safeParse(bad).success, false);
  }

  const tooMany = Array.from({ length: 17 }, (_, i) => ({
    id: `p-${i}`,
    name: `Profile ${i}`,
  }));
  assert.equal(
    configSchema.safeParse({ ...legacy, deskProfiles: tooMany }).success,
    false,
  );
});
test("arbitrary variable DPI accepted for dpi and dpiShift while out-of-range or leading-zero values are rejected", () => {
  for (const kind of ["dpi", "dpiShift"] as const) {
    for (const good of ["100", "450", "650", "1150", "35000"]) {
      assert.equal(
        validStep({ kind, value: good }, []),
        true,
        `${kind} should accept ${good}`,
      );
    }
    for (const bad of ["50", "99", "0800", "40000", "", "abc", "1200.5"]) {
      assert.equal(
        validStep({ kind, value: bad }, []),
        false,
        `${kind} should reject ${bad}`,
      );
    }
  }
  const c = starter();
  assert.equal(
    describeStep({ kind: "dpiShift", value: "650" }, c.pages),
    "Hold → 650 DPI",
  );
  const shiftKey = {
    ...blank(),
    steps: [{ kind: "dpiShift" as const, value: "650" }],
  };
  const planned = plan(shiftKey, { type: "key", index: 0 }, c.pages);
  assert.equal(planned.valid, true);
  assert.equal(planned.summary, "Hold → 650 DPI");
});
test("mouseBindings parse, validate, round-trip, and stay backwards-compatible", () => {
  const legacy = starter();
  assert.equal("mouseBindings" in legacy, false);
  assert.deepEqual(configSchema.parse(legacy), legacy);

  const bindings = [
    {
      cid: 0x00c4,
      name: "DPI Shift / Sniper",
      mode: "holdDpi" as const,
      holdDpi: 650,
    },
    {
      cid: 0x0056,
      name: "Forward",
      mode: "steps" as const,
      steps: [
        { kind: "hotkey" as const, value: "Ctrl+Shift+M" },
        { kind: "light" as const, value: "toggle" },
      ],
    },
  ];
  for (const b of bindings) {
    assert.deepEqual(mouseBindingSchema.parse(b), b);
  }
  const withBindings = { ...legacy, mouseBindings: bindings };
  assert.deepEqual(configSchema.parse(withBindings), withBindings);

  const badBindings = [
    { cid: 0, name: "Zero CID", mode: "holdDpi", holdDpi: 600 },
    { cid: 70000, name: "Huge CID", mode: "holdDpi", holdDpi: 600 },
    { cid: 83, name: "   ", mode: "holdDpi", holdDpi: 600 },
    { cid: 83, name: "Bad mode", mode: "native" },
    { cid: 83, name: "Low DPI", mode: "holdDpi", holdDpi: 50 },
    { cid: 83, name: "High DPI", mode: "holdDpi", holdDpi: 40000 },
    {
      cid: 83,
      name: "Too many steps",
      mode: "steps",
      steps: Array.from({ length: 9 }, () => ({ kind: "hotkey", value: "Ctrl+C" })),
    },
  ];
  for (const bad of badBindings) {
    assert.equal(mouseBindingSchema.safeParse(bad).success, false);
  }

  const tooManyBindings = Array.from({ length: 33 }, (_, i) => ({
    cid: i + 1,
    name: `Button ${i + 1}`,
    mode: "holdDpi" as const,
    holdDpi: 650,
  }));
  assert.equal(
    configSchema.safeParse({ ...legacy, mouseBindings: tooManyBindings })
      .success,
    false,
  );
});
