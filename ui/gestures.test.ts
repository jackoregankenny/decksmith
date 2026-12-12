import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  conflict,
  DOUBLE_MS,
  Gestures,
  HOLD_MS,
  type Binding,
  type Gesture,
} from "./gestures";

function bind(gesture: Gesture, overrides: Partial<Binding> = {}): Binding {
  return {
    id: gesture,
    device: "pedals",
    control: "left",
    name: "Left",
    gesture,
    page: "work",
    index: 1,
    ...overrides,
  };
}

function rig(t: TestContext, ...bindings: Binding[]) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  t.mock.method(performance, "now", () => Date.now());
  const events: [string, string | null | undefined][] = [];
  const pages: (string | null)[] = [];
  const engine = new Gestures(
    (binding, ticket) => events.push([binding.id, ticket]),
    (page) => pages.push(page),
  );
  return {
    events,
    pages,
    engine,
    tick: (ms: number) => t.mock.timers.tick(ms),
    edge: (
      down: boolean,
      ticket?: string | null,
      control = "left",
      device = "pedals",
    ) => engine.edge(device, control, down, bindings, ticket),
  };
}

test("press and release use their own tickets and ignore repeats and unmatched releases", (t) => {
  const { edge, events, tick } = rig(t, bind("press"), bind("release"));
  edge(false, "orphan");
  edge(true, "down");
  edge(true, "repeat");
  tick(3000);
  edge(false, "up");
  edge(false, "repeat-up");
  assert.deepEqual(events, [
    ["press", "down"],
    ["release", "up"],
  ]);
});

test("wheel steps fire immediately without release events", (t) => {
  const control = "wheel-up";
  const { edge, events } = rig(t, bind("press", { control }));
  edge(true, "first", control);
  edge(true, "second", control);
  edge(false, "orphan", control);
  assert.deepEqual(events, [
    ["press", "first"],
    ["press", "second"],
  ]);
});

test("wheel steps cannot be held, released or used in chords", () => {
  const control = "wheel-left";
  for (const gesture of ["hold", "layer", "release", "tap", "double"] as const)
    assert.ok(conflict(bind(gesture, { control }), []));
  assert.ok(conflict(bind("chord", { other: control }), []));
  assert.ok(conflict(bind("chord", { control, other: "mouse-back" }), []));
});

test("tap without double fires on release without extra delay, even in simulation", (t) => {
  const { edge, events, tick } = rig(t, bind("tap"), bind("hold"));
  edge(true);
  tick(HOLD_MS - 1);
  edge(false, null);
  assert.deepEqual(events, [["tap", null]]);
  tick(HOLD_MS);
  assert.equal(events.length, 1);
});

test("double tap consumes both taps and uses the second release ticket only", (t) => {
  const { edge, events, tick } = rig(
    t,
    bind("tap"),
    bind("double"),
    bind("hold"),
  );
  edge(true, "a");
  edge(false, "b");
  tick(DOUBLE_MS - 1);
  assert.deepEqual(events, []);
  edge(true, "c");
  edge(false, "d");
  tick(HOLD_MS * 2);
  assert.deepEqual(events, [["double", "d"]]);
  edge(true, "e");
  edge(false, "f");
  tick(DOUBLE_MS);
  assert.deepEqual(events.at(-1), ["tap", "f"]);
});

test("unpaired double-only taps expire and never produce a single action", (t) => {
  const { edge, events, tick } = rig(t, bind("double"));
  edge(true);
  edge(false);
  tick(DOUBLE_MS + 1);
  edge(true);
  edge(false);
  tick(DOUBLE_MS + 1);
  assert.deepEqual(events, []);
});

test("hold fires once and consumes the release, independent of an earlier short tap", (t) => {
  const { edge, events, tick } = rig(
    t,
    bind("tap"),
    bind("double"),
    bind("hold"),
  );
  edge(true);
  edge(false, "short");
  edge(true, "long");
  tick(HOLD_MS);
  edge(true, "repeat");
  tick(HOLD_MS);
  edge(false, "up");
  tick(DOUBLE_MS);
  assert.deepEqual(events, [
    ["tap", "short"],
    ["hold", "long"],
  ]);
});

test("chord uses the last press in either order and requires both controls on the same device", (t) => {
  const { edge, events } = rig(t, bind("chord", { other: "right" }));
  edge(true);
  edge(true, "wrong", "right", "other");
  assert.deepEqual(events, []);
  edge(true, "right", "right");
  edge(true, "repeat", "right");
  edge(false);
  edge(false, null, "right");
  edge(true, null, "right");
  edge(true, "left");
  assert.deepEqual(events, [
    ["chord", "right"],
    ["chord", "left"],
  ]);
});

test("layer stack restores the previous page and handles out-of-order release", (t) => {
  const { edge, pages, events } = rig(
    t,
    bind("layer"),
    bind("layer", { id: "second", device: "keyboard", page: "media" }),
  );
  edge(true);
  edge(true);
  edge(true, null, "left", "keyboard");
  edge(false, null, "left", "keyboard");
  edge(true, null, "left", "keyboard");
  edge(false);
  edge(false, null, "left", "keyboard");
  assert.deepEqual(pages, ["work", "media", "work", "media", null]);
  assert.deepEqual(events, []);
});

test("reset drops queued taps, active holds and layer state, then accepts fresh presses", (t) => {
  const { edge, tick, engine, pages, events } = rig(
    t,
    bind("tap"),
    bind("double"),
    bind("hold"),
    bind("layer", { control: "center" }),
  );
  edge(true);
  edge(false);
  edge(true);
  edge(true, null, "center");
  engine.reset();
  engine.reset();
  edge(false);
  tick(HOLD_MS);
  assert.deepEqual(events, []);
  assert.deepEqual(pages, ["work", null]);
  edge(true, "fresh");
  tick(HOLD_MS);
  assert.deepEqual(events, [["hold", "fresh"]]);
});

test("suspended callbacks do not use expired tickets", (t) => {
  const { edge, tick, events } = rig(
    t,
    bind("tap"),
    bind("double"),
    bind("hold"),
  );
  edge(true, "hold");
  edge(false, "tap");
  edge(true, "another-hold");
  t.mock.timers.setTime(2000);
  tick(1);
  edge(false, "late-release");
  assert.deepEqual(events, []);
});

test("a delayed hold timer and a racing release cannot fire twice", (t) => {
  const { edge, tick, events } = rig(t, bind("hold"));
  edge(true, "start");
  t.mock.timers.setTime(HOLD_MS);
  edge(false, "release");
  tick(1);
  assert.deepEqual(events, [["hold", "release"]]);
  edge(true, "suspended");
  t.mock.timers.setTime(3000);
  edge(false, "late");
  tick(1);
  assert.equal(events.length, 1);
});

test("accidentally conflicting assignments never dispatch partial actions", (t) => {
  const { edge, tick, events } = rig(t, bind("tap"), bind("press"));
  edge(true, "down");
  edge(false, "up");
  tick(HOLD_MS);
  assert.deepEqual(events, []);
});

test("conflicts are symmetric, account for both chord controls, and allow editing in place", () => {
  const chord = bind("chord", { other: "right" });
  const right = bind("tap", { control: "right" });
  for (const [a, b] of [
    [chord, right],
    [bind("layer"), bind("press")],
    [bind("hold"), bind("release")],
    [bind("tap"), bind("tap", { id: "duplicate" })],
    [bind("double"), bind("press")],
  ]) {
    assert.ok(conflict(a, [b]));
    assert.ok(conflict(b, [a]));
  }
  assert.ok(conflict(bind("chord"), []));
  assert.ok(conflict(bind("chord", { other: "left" }), []));
  assert.equal(conflict(chord, [chord]), null);
  assert.equal(conflict({ ...chord, device: "another" }, [right]), null);
  assert.equal(conflict(bind("tap"), [bind("double"), bind("hold")]), null);
  assert.equal(conflict(bind("press"), [bind("release")]), null);
});
