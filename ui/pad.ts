import type { Config } from "./model";
import type { Binding } from "./gestures";

export type Pad = NonNullable<Config["pads"]>[number];
export const macroDevice = "macropad";
export const layout = [
  { id: "pad-key1", name: "Key 1", action: "Previous track" },
  { id: "pad-key2", name: "Key 2", action: "Play / pause" },
  { id: "pad-key3", name: "Key 3", action: "Next track" },
  { id: "pad-click", name: "Dial click", action: "Mute" },
  { id: "pad-left", name: "Turn left", action: "Volume down" },
  { id: "pad-right", name: "Turn right", action: "Volume up" },
];
export const isTurn = (id: string) => id === "pad-left" || id === "pad-right";

// Find the original media actions even after the user has moved or relabeled keys.
// Only the simulator receives defaults. An empty saved map stays empty.
export function withVirtualPad(c: Config): Config {
  if (c.pads !== undefined) return c;
  const bindings = c.bindings?.slice() ?? [];
  for (const { id, name, action } of layout) {
    if (bindings.length >= 256) break;
    const page = c.pages.find((p) => p.id === "media");
    const index =
      page?.keys.findIndex(
        (k) =>
          k.steps.length === 1 &&
          k.steps[0].kind === "media" &&
          k.steps[0].value === action,
      ) ?? -1;
    if (page && index >= 0)
      bindings.push({
        id,
        device: macroDevice,
        control: id,
        name,
        gesture: "press",
        page: page.id,
        index,
      });
  }
  return { ...c, pads: [], bindings };
}
export function sourceControl(id: string, pad?: Pad) {
  const i = layout.findIndex((l) => l.id === id);
  return i < 0 ? id : pad?.inputs[i]?.control;
}
export function logicalControl(raw: string, pad?: Pad) {
  const i = pad?.inputs.findIndex((k) => k?.control === raw) ?? -1;
  return i < 0 ? raw : layout[i].id;
}
export function capture(
  pad: Pad,
  i: number,
  input: { control: string; name: string },
  bindings: Binding[],
) {
  const other = pad.inputs.findIndex((k) => k?.control === input.control);
  if (other !== -1 && other !== i)
    return {
      error:
        "Already used by " +
        layout[other].name +
        ". Give each control a distinct keycode.",
    };
  if (
    bindings.some(
      (b) =>
        b.device === pad.device &&
        (b.control === input.control || b.other === input.control),
    )
  )
    return {
      error:
        "This signal already has a direct mapping. Remove that mapping first.",
    };
  const inputs = pad.inputs.slice();
  inputs[i] = input;
  return { pad: { ...pad, inputs } };
}
export function copyable(c: Config, pad: Pad) {
  // Avoid doubling built-in system media keys. Copy only dedicated F13–F24 mappings.
  const spare = (id: string) => {
    const i = layout.findIndex((l) => l.id === id);
    return /^F(1[3-9]|2[0-4])$/i.test(pad.inputs[i]?.name ?? "");
  };
  return (c.bindings ?? []).filter(
    (b) =>
      b.device === macroDevice &&
      spare(b.control) &&
      (!b.other || spare(b.other)),
  );
}
