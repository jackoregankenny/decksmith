import { z } from "zod";

export const palette = [
  "#f8f7f2",
  "#65c7ff",
  "#36373b",
  "#ff702e",
  "#ffca5e",
  "#75e3ad",
  "#ff746c",
  "#c1a6ff",
];
export function ink(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 141 ? "#202123" : "#fcfcfa";
}
export const media = [
  "Play / pause",
  "Next track",
  "Previous track",
  "Stop",
  "Mute",
  "Volume up",
  "Volume down",
] as const;
export const apps = [
  "Calculator",
  "Notepad",
  "File Explorer",
  "Paint",
  "Task Manager",
  "Settings",
  "Lock PC",
] as const;
export const types = {
  hotkey: "Hotkey",
  media: "Media control",
  volume: "Set volume",
  light: "Key Light",
  dpi: "Mouse DPI",
  dpiShift: "Hold to DPI (variable)",
  app: "Built-in app",
  local: "App, file or folder",
  url: "Open URL",
  page: "Switch page",
  wait: "Delay",
};
export type Kind = keyof typeof types;
export type LocalTarget = {
  toggle?: boolean;
  id: string;
  name: string;
  path: string;
  kind: "app" | "file" | "folder";
  icon: string | null;
};
export type TargetMap = Record<string, LocalTarget>;
export const stepSchema = z.object({
  kind: z.enum(Object.keys(types) as [Kind, ...Kind[]]),
  value: z.string().max(1024),
});
export const mouseBindingSchema = z.object({
  cid: z.int().min(1).max(65535),
  name: z.string().trim().min(1).max(40),
  mode: z.enum(["holdDpi", "steps"]),
  holdDpi: z.int().min(100).max(35000).optional(),
  steps: z.array(stepSchema).max(8).optional(),
});
export type MouseBinding = z.infer<typeof mouseBindingSchema>;
const midiSchema = z.object({
  type: z.enum(["note", "cc"]),
  channel: z.int().min(1).max(16),
  number: z.int().min(0).max(127),
});
const faceSchema = z.object({
  label: z.string().max(18),
  icon: z.string().regex(/^[A-Za-z0-9]{1,40}$/),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  targetId: z
    .string()
    .regex(/^[0-9a-f]{32}$/)
    .optional(),
  steps: z.array(stepSchema).max(8),
  midi: midiSchema.optional(),
  widget: z
    .enum([
      "clock",
      "cpu",
      "ram",
      "volume",
      "mic",
      "status",
      "light",
      "battery",
      "dpi",
    ])
    .optional(),
  channel: z
    .string()
    .regex(/^[a-z0-9_-]{0,40}$/)
    .optional(),
  artwork: z
    .string()
    .max(160000)
    .regex(/^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/)
    .optional(),
  useArtwork: z.boolean().optional(),
});
const pageSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  name: z.string().trim().min(1).max(24),
  keys: z.array(faceSchema).length(15),
});
export const profileAppSchema = z
  .string()
  .min(5)
  .max(100)
  .regex(/^[^\x00-\x1f\\/:*?"<>|]+\.exe$/i);
export const deskProfileSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  name: z.string().trim().min(1).max(28),
  pageId: z.string().max(40).optional(),
  mouseProfile: z.int().min(1).max(5).optional(),
  mouseDpi: z.int().min(100).max(35000).optional(),
  light: z
    .object({
      on: z.boolean(),
      brightness: z.int().min(1).max(100).optional(),
      kelvin: z.int().min(2900).max(7000).optional(),
    })
    .optional(),
  app: profileAppSchema.optional(),
});
export type DeskProfile = z.infer<typeof deskProfileSchema>;
export const configSchema = z
  .object({
    version: z.literal(1),
    active: z.string(),
    illustratedControllers: z.array(z.string().min(1).max(64)).optional(),
    pads: z
      .array(
        z.object({
          device: z.string().min(1).max(64),
          name: z.string().min(1).max(128),
          inputs: z
            .array(
              z
                .object({
                  control: z.string().min(1).max(64),
                  name: z.string().min(1).max(64),
                })
                .nullable(),
            )
            .length(6)
            .refine(
              (list) =>
                new Set(list.filter(Boolean).map((x) => x!.control)).size ===
                list.filter(Boolean).length,
            ),
        }),
      )
      .max(32)
      .optional(),
    profiles: z
      .array(z.object({ app: profileAppSchema, page: z.string().max(40) }))
      .max(50)
      .optional(),
    followApps: z.boolean().optional(),
    deskProfiles: z.array(deskProfileSchema).max(16).optional(),
    activeDeskProfile: z.string().max(40).optional(),
    mouseBindings: z.array(mouseBindingSchema).max(32).optional(),
    bindings: z
      .array(
        z.object({
          id: z.string().min(1).max(40),
          device: z.string().min(1).max(64),
          deviceName: z.string().max(128).optional(),
          control: z.string().min(1).max(64),
          name: z.string().min(1).max(64),
          other: z.string().max(64).optional(),
          otherName: z.string().max(64).optional(),
          gesture: z.enum([
            "press",
            "release",
            "tap",
            "double",
            "hold",
            "chord",
            "layer",
          ]),
          page: z.string().max(40),
          followPage: z.boolean().optional(),
          index: z.int().min(0).max(14),
        }),
      )
      .max(256)
      .optional(),
    pages: z.array(pageSchema).min(1).max(20),
  })
  .refine(
    (c) =>
      new Set(c.pages.map((p) => p.id)).size === c.pages.length &&
      c.pages.some((p) => p.id === c.active) &&
      c.pages.every((p) => {
        const ms = p.keys.filter((k) => k.midi).map((k) => midiId(k.midi!));
        return new Set(ms).size === ms.length;
      }),
  );
export type Config = z.infer<typeof configSchema>;
export type Page = Config["pages"][number];
export type Face = Page["keys"][number];
export type Midi = z.infer<typeof midiSchema>;
export type Step = z.infer<typeof stepSchema>;
export type Input = { type: "key"; index: number } | (Midi & { value: number });
export const blank = (): Face => ({
  label: "",
  icon: "None",
  color: palette[0],
  steps: [],
});
export const empty = (k: Face) =>
  !(k.artwork && k.useArtwork) &&
  !k.widget &&
  !k.targetId &&
  !k.label &&
  k.icon === "None" &&
  !k.steps.length &&
  !k.midi;
export function newPage(
  name: string,
  id = crypto.randomUUID() as string,
): Page {
  return { id, name, keys: Array.from({ length: 15 }, blank) };
}
function firstExisting(preferred: string, pages: Page[]): string | undefined {
  return pages.some((p) => p.id === preferred) ? preferred : pages[0]?.id;
}
export function defaultDeskProfiles(pages: Page[]): DeskProfile[] {
  return [
    {
      id: "work",
      name: "Daily / Work",
      pageId: firstExisting("everyday", pages),
      mouseProfile: 1,
      mouseDpi: 1600,
      light: { on: true, brightness: 55, kelvin: 4500 },
    },
    {
      id: "gaming",
      name: "Gaming",
      pageId: firstExisting("work", pages),
      mouseProfile: 2,
      mouseDpi: 800,
      light: { on: false },
    },
    {
      id: "call",
      name: "Video Call",
      pageId: firstExisting("media", pages),
      mouseProfile: 1,
      light: { on: true, brightness: 70, kelvin: 4200 },
    },
  ];
}
export function starter(): Config {
  const key = (
    label: string,
    icon: string,
    color: number,
    kind: Kind,
    value: string,
    ...steps: Step[]
  ): Face => ({
    label,
    icon,
    color: palette[color],
    steps: [{ kind, value }, ...steps],
  });
  const pad = (...keys: Face[]) => [
    ...keys,
    ...Array.from({ length: 15 - keys.length }, blank),
  ];
  return {
    version: 1,
    active: "everyday",
    bindings: [
      {
        id: "left",
        device: "virtual",
        control: "left",
        name: "Left",
        gesture: "press",
        page: "everyday",
        index: 6,
      },
      {
        id: "center",
        device: "virtual",
        control: "center",
        name: "Center",
        gesture: "layer",
        page: "media",
        index: 0,
      },
      {
        id: "right",
        device: "virtual",
        control: "right",
        name: "Right",
        gesture: "press",
        page: "everyday",
        index: 8,
      },
    ],
    pages: [
      {
        id: "everyday",
        name: "Everyday",
        keys: pad(
          key("Capture", "ScanLine", 5, "hotkey", "Win+Shift+S"),
          key("Files", "Folder", 4, "app", "File Explorer"),
          key("Search", "Search", 1, "hotkey", "Win+S"),
          key("Notes", "NotebookPen", 7, "app", "Notepad"),
          key(
            "Focus",
            "Moon",
            7,
            "hotkey",
            "Win+D",
            { kind: "wait", value: "500" },
            { kind: "app", value: "Notepad" },
          ),
          key("Previous", "SkipBack", 1, "media", "Previous track"),
          key("Play / Pause", "Play", 3, "media", "Play / pause"),
          key("Next", "SkipForward", 1, "media", "Next track"),
          key("Mute", "VolumeX", 6, "media", "Mute"),
          key("Media", "Headphones", 7, "page", "media"),
          key("Copy", "Copy", 7, "hotkey", "Ctrl+C"),
          key("Paste", "Clipboard", 7, "hotkey", "Ctrl+V"),
          key("Undo", "Undo2", 4, "hotkey", "Ctrl+Z"),
          key("GitHub", "Globe", 5, "url", "https://github.com/"),
          blank(),
        ),
      },
      {
        id: "media",
        name: "Media",
        keys: pad(
          key("Mute", "VolumeX", 6, "media", "Mute"),
          key("Quieter", "Volume1", 1, "media", "Volume down"),
          key("Louder", "Volume2", 5, "media", "Volume up"),
          {
            ...key("Level", "SlidersHorizontal", 7, "volume", "50"),
            midi: { type: "cc", number: 7, channel: 1 },
          },
          key("Music", "Music", 7, "url", "https://music.youtube.com/"),
          key("Previous", "SkipBack", 1, "media", "Previous track"),
          {
            ...key("Play / Pause", "Play", 3, "media", "Play / pause"),
            midi: { type: "note", channel: 1, number: 60 },
          },
          key("Next", "SkipForward", 1, "media", "Next track"),
          key("Stop", "Square", 6, "media", "Stop"),
          blank(),
          key("Everyday", "House", 3, "page", "everyday"),
        ),
      },
      {
        id: "work",
        name: "Work",
        keys: pad(
          key("Desktop", "Monitor", 1, "hotkey", "Win+D"),
          key("New tab", "PanelsTopLeft", 5, "hotkey", "Ctrl+T"),
          key("Calculator", "Calculator", 4, "app", "Calculator"),
          key("Mail", "Mail", 5, "url", "https://mail.google.com/"),
          key("Save", "Save", 3, "hotkey", "Ctrl+S"),
          key("Everyday", "House", 3, "page", "everyday"),
        ),
      },
      {
        id: "system",
        name: "System",
        keys: pad(
          { ...blank(), label: "Local time", widget: "clock" },
          { ...blank(), label: "CPU", widget: "cpu", color: palette[5] },
          { ...blank(), label: "Memory", widget: "ram", color: palette[7] },
          {
            ...key("Speakers", "VolumeX", 1, "media", "Mute"),
            widget: "volume",
          },
          { ...blank(), label: "Microphone", widget: "mic", color: palette[4] },
          key("Previous", "SkipBack", 1, "media", "Previous track"),
          key("Play / Pause", "Play", 3, "media", "Play / pause"),
          key("Next", "SkipForward", 1, "media", "Next track"),
          key("Quieter", "Volume1", 1, "media", "Volume down"),
          key("Louder", "Volume2", 5, "media", "Volume up"),
          key("Everyday", "House", 3, "page", "everyday"),
          key("Task Manager", "Monitor", 4, "app", "Task Manager"),
        ),
      },
    ],
  };
}

export function swap(page: Page, a: number, b: number): Page {
  const keys = page.keys.slice();
  [keys[a], keys[b]] = [keys[b], keys[a]];
  return { ...page, keys };
}
export function moveKey(
  config: Config,
  page: Page,
  a: number,
  b: number,
): Config {
  return {
    ...config,
    pages: config.pages.map((p) => (p.id === page.id ? swap(p, a, b) : p)),
    bindings: config.bindings?.map((binding) => {
      if (
        binding.followPage ||
        binding.page !== page.id ||
        binding.gesture === "layer"
      )
        return binding;
      if (binding.index === a) return { ...binding, index: b };
      if (binding.index === b) return { ...binding, index: a };
      return binding;
    }),
  };
}
export const midiId = (m: Midi) => [m.type, m.channel, m.number].join("/");
export function route(page: Page, input: Input, levels: Map<string, number>) {
  if (input.type === "key") return input.index;
  const id = midiId(input);
  const last = levels.get(id) ?? 0;
  levels.set(id, input.value);
  const index = page.keys.findIndex((k) => k.midi && midiId(k.midi) === id);
  if (input.type === "note") return input.value > 0 ? index : -1;
  // Only a single absolute adjustment follows the fader.
  const steps = page.keys[index]?.steps;
  if (steps?.length === 1 && fader(steps[0])) return index;
  return last < 64 && input.value >= 64 ? index : -1;
}
export const modifiers = ["Ctrl", "Alt", "Shift", "Win"];
export const keys = [
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
  ...Array.from({ length: 24 }, (_, i) => "F" + (i + 1)),
  "Enter",
  "Esc",
  "Space",
  "Tab",
  "Backspace",
  "Delete",
  "Insert",
  "Home",
  "End",
  "Left",
  "Right",
  "Up",
  "Down",
  "PageUp",
  "PageDown",
  "PrintScreen",
];
export function validHotkey(value: string) {
  const parts = value.split("+"),
    key = parts.pop()!;
  return (
    keys.includes(key) &&
    parts.every((p) => modifiers.includes(p)) &&
    new Set(parts).size === parts.length
  );
}
export const dpiPresets = ["400", "800", "1200", "1600", "2400", "3200", "6400"];
export const lightCommands = {
  toggle: "Toggle power",
  on: "Turn on",
  off: "Turn off",
  brighter: "Brighter (+5%)",
  dimmer: "Dimmer (−5%)",
  warmer: "Warmer (−200 K)",
  cooler: "Cooler (+200 K)",
};
export function fader(step: Step) {
  if (step.kind === "volume")
    return { label: "volume", prefix: "", min: 0, max: 100, unit: "%" };
  if (step.kind !== "light" || !validStep(step, [])) return;
  if (step.value.startsWith("brightness:"))
    return {
      label: "brightness",
      prefix: "brightness:",
      min: 1,
      max: 100,
      unit: "%",
    };
  if (step.value.startsWith("temperature:"))
    return {
      label: "temperature",
      prefix: "temperature:",
      min: 2900,
      max: 7000,
      unit: " K",
    };
}
export function validStep(s: Step, pages: Page[], targets: TargetMap = {}) {
  const v = s.value;
  switch (s.kind) {
    case "hotkey":
      return validHotkey(v);
    case "media":
      return (media as readonly string[]).includes(v);
    case "volume":
      return /^\d{1,3}$/.test(v) && +v <= 100;
    case "dpi":
    case "dpiShift":
      return /^[1-9]\d{2,4}$/.test(v) && +v >= 100 && +v <= 35000;
    case "light":
      return (
        Object.hasOwn(lightCommands, v) ||
        /^brightness:([1-9]\d?|100)$/.test(v) ||
        (/^temperature:\d{4}$/.test(v) &&
          +v.slice(12) >= 2900 &&
          +v.slice(12) <= 7000)
      );
    case "wait":
      return /^\d{1,5}$/.test(v) && +v <= 10000 && +v >= 1;
    case "page":
      return pages.some((p) => p.id === v);
    case "url":
      try {
        const url = new URL(v);
        return (
          /^https?:\/\//i.test(v) &&
          !/[\s"\\]/.test(v) &&
          !url.username &&
          !url.password &&
          !!url.hostname
        );
      } catch {
        return false;
      }
    case "local":
      return /^[0-9a-f]{32}$/.test(v) && !!targets[v];
    case "app":
      return (apps as readonly string[]).includes(v);
  }
}
export function describeStep(
  { kind, value }: Step,
  pages: Page[],
  targets: TargetMap = {},
): string {
  switch (kind) {
    case "page":
      return (
        "Switch to " +
        (pages.find((p) => p.id === value)?.name ?? "missing page")
      );
    case "volume":
      return "Set volume to " + value + "%";
    case "dpi":
      return "Set mouse to " + value + " DPI";
    case "dpiShift":
      return "Hold → " + value + " DPI";
    case "light": {
      const range = fader({ kind, value });
      if (range)
        return (
          "Set " +
          range.label +
          " to " +
          value.slice(range.prefix.length) +
          range.unit
        );
      return (
        "Key Light · " + lightCommands[value as keyof typeof lightCommands]
      );
    }
    case "local":
      if (targets[value]?.toggle)
        return "Show, minimize or launch " + targets[value].name;
      return (
        (targets[value]?.kind === "app" ? "Launch " : "Open ") +
        (targets[value]?.path ?? "missing target")
      );
    case "app":
      return value === "Lock PC" ? value : "Launch " + value;
    case "url":
      return "Open " + value;
    case "wait":
      return "Wait " + value + " ms";
    default:
      return value;
  }
}
export function plan(
  key: Face,
  input: Input,
  pages: Page[],
  targets: TargetMap = {},
) {
  const steps = key.steps.map((s) => {
    if (input.type !== "cc" || key.steps.length !== 1) return s;
    const range = fader(s);
    if (!range) return s;
    const { min, max, prefix } = range;
    return {
      ...s,
      value: prefix + Math.round(min + (input.value * (max - min)) / 127),
    };
  });
  const error = steps.findIndex((s) => !validStep(s, pages, targets));
  const summary = steps
    .map((step) => describeStep(step, pages, targets))
    .join(" → ");
  return {
    steps,
    summary:
      error >= 0
        ? "Check step " + (error + 1) + " · " + types[steps[error].kind]
        : summary || "No action assigned",
    valid: error < 0 && !!steps.length,
  };
}
// Shared layouts never carry input bindings or executable actions.
export function importLayout(data: unknown): Page {
  const p = pageSchema.parse(data);
  return {
    ...newPage(p.name),
    keys: p.keys.map(({ label, icon, color }) => ({
      label,
      icon,
      color,
      steps: [],
    })),
  };
}
