import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { listen, mac, send, type Status, type ControllerInfo } from "./bridge";
import { Gestures, isWheel, type Binding } from "./gestures";
import type { Config } from "./model";
import type { Snapshot } from "./Widgets";
import { appPage } from "./Profiles";
import {
  capture,
  layout,
  logicalControl,
  macroDevice,
  sourceControl,
  type Pad,
} from "./pad";

const none: Binding[] = [];
export type Mapping = Binding;
export type Control = { control: string; name: string };
export const pedals: Control[] = [
  { control: "left", name: "Left" },
  { control: "center", name: "Center" },
  { control: "right", name: "Right" },
];
const mouseControls: Control[] = [
  { control: "mouse-back", name: "Back" },
  { control: "mouse-forward", name: "Forward" },
  { control: "mouse-middle", name: "Middle click" },
  { control: "wheel-up", name: "Scroll up" },
  { control: "wheel-down", name: "Scroll down" },
  { control: "wheel-left", name: "Tilt left" },
  { control: "wheel-right", name: "Tilt right" },
];
export function pickControl(
  field: "control" | "other",
  control: string,
  name: string,
): Partial<Mapping> {
  if (field === "other") return { other: control, otherName: name };
  if (!isWheel(control)) return { control, name };
  return {
    control,
    name,
    gesture: "press",
    other: undefined,
    otherName: undefined,
  };
}
export type Controls = ReturnType<typeof useControls>;
export function useControls(
  config: Config,
  status: Status,
  fire: (b: Binding, ticket?: string | null) => void,
) {
  const [visible, show] = useState(false);
  const [items, setItems] = useState<ControllerInfo[]>();
  const [source, choose] = useState("virtual");
  const [draft, edit] = useState<Mapping | null>(null);
  const [learning, learn] = useState<
    "control" | "other" | { slot: number } | null
  >(null);
  const [setup, configure] = useState<Pad | null>(null);
  const [problem, warn] = useState("");
  const [snapshot, sample] = useState<Snapshot>();
  const [simLayer, preview] = useState<string | null>(null);
  const [liveLayer, layer] = useState<string | null>(null);
  const [held, hold] = useState<string[]>([]);
  const [physical, press] = useState<string[]>([]);
  const latest = useRef(fire);
  useLayoutEffect(() => {
    latest.current = fire;
  });
  const [real] = useState(
    () => new Gestures((b, t) => latest.current(b, t), layer),
  );
  const [test] = useState(
    () => new Gestures((b) => latest.current(b), preview),
  );
  const bindings = config.bindings ?? none;
  const device = status.controller?.id;
  const mappedPad = config.pads?.find((p) => p.device === device);
  const savedPad = config.pads?.find((p) => p.device === source);
  const pad = source === macroDevice || !!savedPad || !!setup;
  const illustrated = config.illustratedControllers?.includes(source) ?? false;
  function setupPad(next: Pad | null) {
    learn(null);
    warn("");
    configure(next);
  }
  const connected = !!device && device === source;
  const native = !mac;
  const locked = status.armed;
  function switchTo(id: string) {
    setupPad(null);
    choose(id);
    edit(null);
    learn(null);
  }
  function toggle(on: boolean) {
    setupPad(null);
    show(on);
    edit(null);
    learn(null);
    if (on && device) choose(device);
  }
  useLayoutEffect(() => {
    if (device) switchTo(device);
    else {
      setupPad(null);
      learn(null);
      edit(null);
    }
  }, [device]);
  useLayoutEffect(() => {
    if (locked) setupPad(null);
  }, [locked]);
  useEffect(() => {
    if (!learning) return;
    // Do not let a learned Enter or Space click the focused Learn button again.
    const prevent = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", prevent, true);
    const timer = setTimeout(() => {
      learn(null);
      if (setup)
        warn("No signal received. Try Learn again or check the pad’s keymap.");
    }, 10000);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", prevent, true);
    };
  }, [learning]);
  useEffect(() => {
    if (!visible || !items || !native) return;
    let id = 0;
    const stop = listen((m) => {
      if (m.type !== "devicesChanged") return;
      clearTimeout(id);
      id = window.setTimeout(() => send("discover"), 600);
    });
    return () => {
      stop();
      clearTimeout(id);
    };
  }, [visible, items, native]);
  useLayoutEffect(() => {
    real.reset();
    press([]);
    if (!device) return;
    const controls = bindings
      .filter((b) => b.device === device)
      .flatMap((b) => (b.other ? [b.control, b.other] : [b.control]))
      .map((id) => sourceControl(id, mappedPad))
      .filter(Boolean);
    send("listen", { device, controls, learn: !!learning && connected });
  }, [device, bindings, learning, locked, connected, real, mappedPad]);
  useLayoutEffect(() => {
    const clear = () => {
      test.reset();
      hold([]);
    };
    clear();
    window.addEventListener("blur", clear);
    return () => {
      test.reset();
      window.removeEventListener("blur", clear);
    };
  }, [visible, bindings, source, test, illustrated]);
  useLayoutEffect(() =>
    listen((m) => {
      if (m.type === "controllers") {
        setItems(m.items);
        return;
      }
      if (m.type === "snapshot") {
        sample(m.data);
        return;
      }
      if (m.type !== "edge" || m.device !== device) return;
      if (m.learn || learning) {
        if (
          m.learn &&
          learning &&
          typeof learning === "object" &&
          setup &&
          connected &&
          m.down
        ) {
          const result = capture(
            setup,
            learning.slot,
            { control: m.control, name: m.name },
            bindings,
          );
          if (result.pad) configure(result.pad);
          warn(result.error ?? "");
          learn(null);
        }
        if (
          m.learn &&
          learning &&
          typeof learning === "string" &&
          draft &&
          connected &&
          m.down
        ) {
          edit({
            ...draft,
            ...pickControl(learning, m.control, m.name),
          });
          learn(null);
        }
        return;
      }
      const control = logicalControl(m.control, mappedPad);
      if (!isWheel(control))
        press((old) =>
          m.down ? [...old, control] : old.filter((id) => id !== control),
        );
      real.edge(m.device, control, m.down, bindings, m.ticket);
    }),
  );
  const auto = appPage(config, snapshot?.app ?? null);
  const overlay = simLayer ?? liveLayer;
  const page =
    config.pages.find((p) => p.id === overlay) ??
    config.pages.find((p) => p.id === (auto ?? config.active))!;
  const foreground = !!config.followApps && !!config.profiles?.length;
  const channels = page.keys
    .filter((k) => k.widget === "status" && k.channel)
    .map((k) => k.channel)
    .join(",");
  const audio = page.keys.some(
    (k) => k.widget === "volume" || k.widget === "mic",
  );
  const enabled =
    !!channels ||
    foreground ||
    audio ||
    page.keys.some((k) => k.widget === "cpu" || k.widget === "ram");
  useEffect(() => {
    if (!native) return;
    send("monitor", {
      enabled,
      audio,
      foreground,
      channels: channels ? channels.split(",") : [],
    });
    if (!enabled) sample(undefined);
  }, [enabled, audio, foreground, native, channels]);
  function edge(control: string, down: boolean) {
    hold((old) =>
      down ? [...old, control] : old.filter((c) => c !== control),
    );
    test.edge(source, control, down, bindings);
  }
  const rows = bindings.filter((b) => b.device === source);
  const virtual = source === "virtual";
  const info = connected
    ? status.controller
    : items?.find((i) => i.id === source);
  const mouse =
    info?.kind === "mouse" ||
    (!info &&
      rows.some((b) => mouseControls.some((m) => m.control === b.control)));
  const controls = new Map<string, string>();
  if (pad) for (const slot of layout) controls.set(slot.id, slot.name);
  else if (virtual || info?.kind === "pedal")
    for (const p of pedals) controls.set(p.control, p.name);
  else if (mouse)
    for (const m of mouseControls) controls.set(m.control, m.name);
  if (!pad)
    for (const b of draft ? [...rows, draft] : rows) {
      if (b.control) controls.set(b.control, b.name);
      if (b.other) controls.set(b.other, b.otherName ?? b.other);
    }
  return {
    illustrated,
    pad,
    setup,
    setupPad,
    savedPad,
    problem,
    items,
    source,
    switchTo,
    visible,
    toggle,
    draft,
    edit,
    learning,
    learn,
    snapshot,
    overlay,
    auto,
    page,
    connected,
    native,
    locked,
    virtual,
    mouse,
    info,
    edge,
    rows,
    controls,
    pressed: (id: string) =>
      (learning &&
        typeof learning === "object" &&
        layout[learning.slot].id === id) ||
      held.includes(id) ||
      (connected && physical.includes(id)),
  };
}
