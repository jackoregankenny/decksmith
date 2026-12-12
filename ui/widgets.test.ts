import assert from "node:assert/strict";
import { test } from "node:test";
import { drawReading, readout, type Snapshot } from "./Widgets";

const data: Snapshot = {
  cpu: 53,
  ram: 85,
  volume: 47,
  muted: true,
  micMuted: false,
  app: null,
};
test("status keys show only current channel data and hide expired values", () => {
  const file = (channel?: string) =>
    readout(
      "status",
      {
        ...data,
        statuses: {
          subway: { text: "5 min", gauge: 0 },
          expired: { text: "Secret", gauge: 85, stale: true },
        },
      },
      new Date(0),
      channel,
    );
  assert.equal(file().value, "Set name");
  assert.equal(file("con").value, "Set name");
  assert.equal(file("missing").value, "Waiting");
  assert.equal(file("constructor").value, "Waiting");
  assert.equal(file("subway").value, "5 min");
  assert.equal(file("subway").gauge, 0);
  assert.equal(file("expired").value, "Stale");
  assert.equal(file("expired").gauge, undefined);
});
test("hardware meters clamp to whole percentages and distinguish mute from zero", () => {
  assert.equal(readout("cpu", data).value, "53%");
  assert.equal(readout("ram", data).gauge, 85);
  assert.equal(readout("volume", data).muted, true);
  assert.equal(readout("volume", data).detail, "MUTED");
  assert.equal(readout("volume", data).value, "47%");
  assert.equal(
    readout("volume", { ...data, volume: 0, muted: false }).value,
    "0%",
  );
  assert.equal(readout("cpu", { ...data, cpu: 101.1 }).value, "100%");
});
test("absent endpoints never appear unmuted", () => {
  assert.equal(readout("mic").value, "N/A");
  assert.equal(readout("mic", data).value, "Unmuted");
  assert.equal(readout("mic", { ...data, micMuted: true }).value, "Muted");
  assert.equal(readout("volume").gauge, undefined);
  assert.equal(readout("cpu", { ...data, cpu: null }).value, "—");
});
test("the clock shows local hours and minutes with leading zeros", () => {
  assert.equal(
    readout("clock", undefined, new Date(2026, 11, 12, 7, 4)).value,
    "07:04",
  );
  assert.equal(
    readout("clock", undefined, new Date(2026, 11, 12, 23, 59)).value,
    "23:59",
  );
});

test("the LCD uses a single title and a visible mute indication instead of the level bar", () => {
  const texts: string[] = [];
  const widths: number[] = [];
  const ctx = {
    fillText: (value: string) => texts.push(value),
    fillRect: (_x: number, _y: number, width: number) => widths.push(width),
  } as unknown as CanvasRenderingContext2D;
  drawReading(ctx, readout("cpu", data), "CPU", "#ffffff", "sans-serif");
  assert.deepEqual(texts, ["CPU", "53%"]);
  assert.deepEqual(widths, [52, 27.56]);
  texts.length = widths.length = 0;
  drawReading(
    ctx,
    readout("volume", data),
    "Speakers",
    "#ffffff",
    "sans-serif",
  );
  assert.deepEqual(texts, ["Speakers", "47%", "MUTED"]);
  assert.deepEqual(widths, []);
});
