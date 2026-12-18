import { useId, useState } from "react";
import {
  describeStep,
  fader,
  lightCommands,
  type MouseBinding,
  type Page,
  type Step,
  type TargetMap,
} from "./model";
import type { MouseProfileInfo } from "./Widgets";

export type MousePinControl = {
  cid: number;
  name: string;
  divertable: boolean;
  isPrimaryClick: boolean;
};

type MouseFormFactor = "g502" | "mx" | "esports";

type ButtonZoneId =
  | "g8"
  | "g7"
  | "sniper"
  | "forward"
  | "back"
  | "middle"
  | "tiltLeft"
  | "tiltRight"
  | "spine";

type ButtonGroup = "thumb" | "top" | "wheel" | "other";

type MappedButton = {
  ctrl: MousePinControl;
  zone: ButtonZoneId | null;
  group: ButtonGroup;
  badge: string;
  label: string;
  onboardButtonIndex: number | null;
  defaultAction: string;
  order: number;
};

function resolveMouseForm(
  model?: string | null,
  vendor?: string | null,
): MouseFormFactor {
  const m = (model ?? "").toLowerCase();
  if (/mx\s*master|mx\s*anywhere|ergo|vertical|lift/.test(m)) return "mx";
  if (/g502|basilisk|naga|g604/.test(m)) return "g502";
  if (
    /viper|superlight|g\s*pro|deathadder|cobra|orochi|pulsar|lamzu|wlmouse/.test(
      m,
    ) ||
    vendor === "Razer"
  )
    return "esports";
  return vendor === "Logitech" ? "g502" : "esports";
}

export function defaultMouseControls(
  model?: string | null,
  vendor?: string | null,
): MousePinControl[] {
  const form = resolveMouseForm(model, vendor);
  if (form === "g502") {
    return [
      {
        cid: 0x00c4,
        name: "Thumb Sniper / DPI-Shift",
        divertable: true,
        isPrimaryClick: false,
      },
      {
        cid: 0x0056,
        name: "Thumb Forward (G5)",
        divertable: true,
        isPrimaryClick: false,
      },
      {
        cid: 0x0053,
        name: "Thumb Back (G4)",
        divertable: true,
        isPrimaryClick: false,
      },
      {
        cid: 0x00fd,
        name: "Index Up (G8)",
        divertable: true,
        isPrimaryClick: false,
      },
      {
        cid: 0x00fc,
        name: "Index Down (G7)",
        divertable: true,
        isPrimaryClick: false,
      },
      {
        cid: 0x0104,
        name: "Top Mode (G9)",
        divertable: true,
        isPrimaryClick: false,
      },
      {
        cid: 0x0052,
        name: "Middle Click",
        divertable: true,
        isPrimaryClick: false,
      },
      {
        cid: 0x005b,
        name: "Wheel Tilt Left",
        divertable: true,
        isPrimaryClick: false,
      },
      {
        cid: 0x005d,
        name: "Wheel Tilt Right",
        divertable: true,
        isPrimaryClick: false,
      },
    ];
  }
  if (form === "mx") {
    return [
      { cid: 0x0056, name: "Forward", divertable: true, isPrimaryClick: false },
      { cid: 0x0053, name: "Back", divertable: true, isPrimaryClick: false },
      {
        cid: 0x00c3,
        name: "Thumb / Gesture",
        divertable: true,
        isPrimaryClick: false,
      },
      {
        cid: 0x0052,
        name: "Middle Click",
        divertable: true,
        isPrimaryClick: false,
      },
      {
        cid: 0x00c4,
        name: "SmartShift Toggle",
        divertable: true,
        isPrimaryClick: false,
      },
    ];
  }
  return [
    { cid: 0x0056, name: "Forward", divertable: true, isPrimaryClick: false },
    { cid: 0x0053, name: "Back", divertable: true, isPrimaryClick: false },
    {
      cid: 0x0052,
      name: "Middle Click",
      divertable: true,
      isPrimaryClick: false,
    },
  ];
}

function formatCid(cid: number): string {
  return "0x" + cid.toString(16).toUpperCase().padStart(4, "0");
}

function shortControlLabel(name: string): string {
  return name
    .replace(
      /^(?:Thumb\s+)?(?:DPI Shift\s*\/\s*Sniper|Sniper\s*\/\s*DPI-?Shift)$/i,
      "Sniper",
    )
    .replace(/^Index Up(?:\s*\(G8\))?$/i, "Index Up")
    .replace(/^Index Down(?:\s*\(G7\))?$/i, "Index Down")
    .replace(/^DPI Up$/i, "Index Up")
    .replace(/^DPI Down$/i, "Index Down")
    .replace(/^Thumb Forward(?:\s*\(G5\))?$/i, "Forward")
    .replace(/^Thumb Back(?:\s*\(G4\))?$/i, "Back")
    .replace(/^Wheel Tilt Left$/i, "Tilt Left")
    .replace(/^Wheel Tilt Right$/i, "Tilt Right")
    .replace(/^Middle Click$/i, "Middle")
    .replace(/^Top Mode(?:\s*\(G9\))?$/i, "Profile")
    .replace(/^Profile Cycle$/i, "Profile")
    .replace(/^SmartShift Toggle$/i, "SmartShift")
    .replace(/^Thumb\s*\/\s*Gesture$/i, "Gesture")
    .trim();
}

function parseOnboardButtons(
  profile?: MouseProfileInfo | null,
): Map<number, string> {
  const map = new Map<number, string>();
  if (!profile?.buttons?.length) return map;
  for (const entry of profile.buttons) {
    const sep = entry.indexOf(": ");
    if (sep < 0) continue;
    const keycap = entry.slice(0, sep).trim();
    const action = entry.slice(sep + 2).trim();
    const m = /^B(\d+)$/i.exec(keycap);
    if (m && action) map.set(Number(m[1]), action);
  }
  return map;
}

export function resolveHardwareAction(
  ctrl: MousePinControl,
  onboardProfile?: MouseProfileInfo | null,
  model?: string | null,
  vendor?: string | null,
): string {
  const form = resolveMouseForm(model, vendor);
  const mapped = mapButton(ctrl, new Set([ctrl.cid]), form, 0);
  const onboardMap = parseOnboardButtons(onboardProfile);
  if (mapped.onboardButtonIndex != null) {
    const live = onboardMap.get(mapped.onboardButtonIndex);
    if (live) {
      if (
        /^dpi shift$/i.test(live) &&
        onboardProfile &&
        onboardProfile.shiftDpiIndex > 0 &&
        onboardProfile.dpiStages[onboardProfile.shiftDpiIndex - 1]
      ) {
        return `DPI Shift (${onboardProfile.dpiStages[onboardProfile.shiftDpiIndex - 1]})`;
      }
      return live;
    }
  }
  return mapped.defaultAction;
}

function shortStepSummary(
  step: Step,
  pages: Page[],
  targets: TargetMap,
): string {
  switch (step.kind) {
    case "light": {
      if (step.value === "toggle") return "Key Light";
      if (step.value === "on") return "Light On";
      if (step.value === "off") return "Light Off";
      const range = fader(step);
      if (range) {
        return `Light ${step.value.slice(range.prefix.length)}${range.unit}`;
      }
      return (
        lightCommands[step.value as keyof typeof lightCommands] ?? "Key Light"
      );
    }
    case "page": {
      const pageName = pages.find((p) => p.id === step.value)?.name;
      return pageName ? `Page · ${pageName}` : "Switch page";
    }
    case "volume":
      return `Vol ${step.value}%`;
    case "dpi":
      return `${step.value} DPI`;
    case "dpiShift":
      return `Hold ${step.value} DPI`;
    case "local":
      return targets[step.value]?.name ?? "App / File";
    case "url":
      try {
        return new URL(step.value).hostname.replace(/^www\./, "");
      } catch {
        return step.value;
      }
    case "wait":
      return `Wait ${step.value}ms`;
    case "hotkey":
    case "media":
    case "app":
    default:
      return step.value;
  }
}

function summarizePinBinding(
  binding: MouseBinding | undefined,
  hardwareAction: string,
  pages: Page[],
  targets: TargetMap,
): { short: string; full: string; bound: boolean } {
  if (!binding) {
    return {
      short: hardwareAction,
      full: `Hardware default: ${hardwareAction}`,
      bound: false,
    };
  }
  if (binding.mode === "holdDpi") {
    const dpi = binding.holdDpi ?? 800;
    return {
      short: `Hold ${dpi} DPI`,
      full: `Hold to slow → ${dpi} DPI`,
      bound: true,
    };
  }
  const steps = binding.steps ?? [];
  if (steps.length === 0) {
    return { short: "No action", full: "No actions assigned", bound: true };
  }
  const first = shortStepSummary(steps[0], pages, targets);
  const short = steps.length > 1 ? `${first} +${steps.length - 1}` : first;
  const full =
    pages.length > 0 || Object.keys(targets).length > 0
      ? steps.map((s) => describeStep(s, pages, targets)).join(" → ")
      : short;
  return { short, full, bound: true };
}

function mapButton(
  ctrl: MousePinControl,
  presentCids: Set<number>,
  form: MouseFormFactor,
  fallbackIndex: number,
): MappedButton {
  const isG502 = form === "g502";
  const label = shortControlLabel(ctrl.name);

  switch (ctrl.cid) {
    case 0x0112:
    case 0x0113:
    case 0x00c3:
      return {
        ctrl,
        zone: "sniper",
        group: "thumb",
        badge: form === "mx" ? "TH" : "SN",
        label,
        onboardButtonIndex: 6,
        defaultAction: form === "mx" ? "Gesture" : "DPI Shift",
        order: 10,
      };
    case 0x0056:
      return {
        ctrl,
        zone: "forward",
        group: "thumb",
        badge: isG502 ? "G5" : "F",
        label,
        onboardButtonIndex: 5,
        defaultAction: "Forward",
        order: 11,
      };
    case 0x0053:
      return {
        ctrl,
        zone: "back",
        group: "thumb",
        badge: isG502 ? "G4" : "B",
        label,
        onboardButtonIndex: 4,
        defaultAction: "Back",
        order: 12,
      };
    case 0x0101:
    case 0x00ff:
      return {
        ctrl,
        zone: "g8",
        group: "top",
        badge: "G8",
        label,
        onboardButtonIndex: 8,
        defaultAction: "DPI Up",
        order: 20,
      };
    case 0x0100:
    case 0x00fe:
      return {
        ctrl,
        zone: "g7",
        group: "top",
        badge: "G7",
        label,
        onboardButtonIndex: 7,
        defaultAction: "DPI Down",
        order: 21,
      };
    case 0x00fd:
      if (
        /dpi\s*up|index\s*up|\bg8\b/i.test(ctrl.name) &&
        !presentCids.has(0x0101) &&
        !presentCids.has(0x00ff)
      ) {
        return {
          ctrl,
          zone: "g8",
          group: "top",
          badge: "G8",
          label,
          onboardButtonIndex: 8,
          defaultAction: "DPI Up",
          order: 20,
        };
      }
      return {
        ctrl,
        zone: "spine",
        group: "top",
        badge: isG502 ? "G9" : "P",
        label,
        onboardButtonIndex: 11,
        defaultAction: "DPI Cycle",
        order: 22,
      };
    case 0x00fc:
      if (
        /dpi\s*down|index\s*down|\bg7\b/i.test(ctrl.name) &&
        !presentCids.has(0x0100) &&
        !presentCids.has(0x00fe)
      ) {
        return {
          ctrl,
          zone: "g7",
          group: "top",
          badge: "G7",
          label,
          onboardButtonIndex: 7,
          defaultAction: "DPI Down",
          order: 21,
        };
      }
      break;
    case 0x00c4:
      if (
        /sniper|shift/i.test(ctrl.name) &&
        !presentCids.has(0x0112) &&
        !presentCids.has(0x0113) &&
        !presentCids.has(0x00c3)
      ) {
        return {
          ctrl,
          zone: "sniper",
          group: "thumb",
          badge: "SN",
          label,
          onboardButtonIndex: 6,
          defaultAction: "DPI Shift",
          order: 10,
        };
      }
      return {
        ctrl,
        zone: "spine",
        group: "top",
        badge: form === "mx" ? "SS" : isG502 ? "G9" : "P",
        label,
        onboardButtonIndex: 11,
        defaultAction: form === "mx" ? "SmartShift" : "Profile Cycle",
        order: 22,
      };
    case 0x0104:
      return {
        ctrl,
        zone: "spine",
        group: "top",
        badge: isG502 ? "G9" : "P",
        label,
        onboardButtonIndex: 11,
        defaultAction: "Profile Cycle",
        order: 22,
      };
    case 0x0052:
      return {
        ctrl,
        zone: "middle",
        group: "wheel",
        badge: "M",
        label,
        onboardButtonIndex: 3,
        defaultAction: "Middle click",
        order: 30,
      };
    case 0x005b:
      return {
        ctrl,
        zone: "tiltLeft",
        group: "wheel",
        badge: "◄",
        label,
        onboardButtonIndex: 9,
        defaultAction: "Tilt Left",
        order: 31,
      };
    case 0x005d:
      return {
        ctrl,
        zone: "tiltRight",
        group: "wheel",
        badge: "►",
        label,
        onboardButtonIndex: 10,
        defaultAction: "Tilt Right",
        order: 32,
      };
    default:
      break;
  }

  const gMatch = /\b(G\d{1,2})\b/i.exec(ctrl.name);
  const badge =
    ctrl.cid === 0x010e || /g-?shift/i.test(ctrl.name)
      ? "GS"
      : ctrl.cid === 0x00d7 || /easy-?switch/i.test(ctrl.name)
        ? "ES"
        : gMatch
          ? gMatch[1].toUpperCase()
          : `B${fallbackIndex + 1}`;

  return {
    ctrl,
    zone: null,
    group: "other",
    badge,
    label,
    onboardButtonIndex: null,
    defaultAction: "Default",
    order: 40 + fallbackIndex,
  };
}

const GROUP_TITLES: Record<ButtonGroup, string> = {
  thumb: "THUMB",
  top: "TOP & INDEX",
  wheel: "SCROLL WHEEL",
  other: "EXTRA",
};

const GROUP_ORDER: ButtonGroup[] = ["thumb", "top", "wheel", "other"];

export function MousePinMap({
  model,
  vendor,
  connected,
  charging,
  activeDpi,
  controls,
  bindings,
  onboardProfile,
  selectedCid,
  pressedCid,
  onSelectCid,
  pages = [],
  targets = {},
}: {
  model?: string | null;
  vendor?: string | null;
  connected: boolean;
  charging?: boolean;
  activeDpi?: number | null;
  controls: MousePinControl[];
  bindings: MouseBinding[];
  onboardProfile?: MouseProfileInfo | null;
  selectedCid: number | null;
  pressedCid: number | null;
  onSelectCid: (ctrl: MousePinControl) => void;
  pages?: Page[];
  targets?: TargetMap;
}) {
  const uid = useId();
  const bodyId = `${uid}-body`;
  const gripId = `${uid}-grip`;
  const rimId = `${uid}-rim`;
  const wheelId = `${uid}-wheel`;
  const steelId = `${uid}-steel`;
  const dropId = `${uid}-drop`;
  const glowId = `${uid}-glow`;

  const [hoveredCid, setHoveredCid] = useState<number | null>(null);

  const form = resolveMouseForm(model, vendor);
  const isG502X = /g502\s*x/i.test(model ?? "");

  const seen = new Set<number>();
  const divertable: MousePinControl[] = [];
  for (const ctrl of controls) {
    if (!ctrl.divertable || ctrl.isPrimaryClick || seen.has(ctrl.cid)) continue;
    seen.add(ctrl.cid);
    divertable.push(ctrl);
  }

  const presentCids = new Set(divertable.map((c) => c.cid));
  const buttons: MappedButton[] = divertable
    .map((ctrl, idx) => mapButton(ctrl, presentCids, form, idx))
    .sort((a, b) => a.order - b.order);

  const bindingMap = new Map<number, MouseBinding>();
  for (const b of bindings) bindingMap.set(b.cid, b);

  const onboardMap = parseOnboardButtons(onboardProfile);

  const zoneToButton = new Map<ButtonZoneId, MappedButton>();
  for (const b of buttons) {
    if (b.zone && !zoneToButton.has(b.zone)) zoneToButton.set(b.zone, b);
  }

  const focusCid = pressedCid ?? hoveredCid ?? selectedCid;
  const focusButton =
    focusCid != null
      ? (buttons.find((b) => b.ctrl.cid === focusCid) ?? null)
      : null;

  const led = !connected
    ? "#5b5f69"
    : charging
      ? "#45d483"
      : vendor === "Razer"
        ? "#44d62c"
        : "#ff5422";

  const dpiDots =
    !connected || activeDpi == null
      ? 0
      : activeDpi >= 2400
        ? 3
        : activeDpi >= 1200
          ? 2
          : 1;

  const badgeText = /mx\s/i.test(model ?? "")
    ? "MX"
    : isG502X
      ? "G502 X"
      : /g502/i.test(model ?? "")
        ? "G502"
        : (vendor || "HID").toUpperCase();

  function zoneClass(zone: ButtonZoneId): string {
    const btn = zoneToButton.get(zone);
    if (!btn) return "mpZone passive";
    const cid = btn.ctrl.cid;
    const isPressed = pressedCid === cid;
    const isSelected = selectedCid === cid;
    const isHovered = hoveredCid === cid;
    const isBound = bindingMap.has(cid);
    return (
      "mpZone interactive" +
      (isBound ? " bound" : "") +
      (isHovered ? " hovered" : "") +
      (isSelected ? " selected" : "") +
      (isPressed ? " pressed" : "")
    );
  }

  function zoneHandlers(zone: ButtonZoneId) {
    const btn = zoneToButton.get(zone);
    if (!btn) return {};
    return {
      "data-pin-cid": btn.ctrl.cid,
      onClick: () => onSelectCid(btn.ctrl),
      onMouseEnter: () => setHoveredCid(btn.ctrl.cid),
      onMouseLeave: () =>
        setHoveredCid((cur) => (cur === btn.ctrl.cid ? null : cur)),
    };
  }

  function hardwareActionFor(btn: MappedButton): string {
    if (btn.onboardButtonIndex != null) {
      const live = onboardMap.get(btn.onboardButtonIndex);
      if (live) {
        if (
          /^dpi shift$/i.test(live) &&
          onboardProfile &&
          onboardProfile.shiftDpiIndex > 0 &&
          onboardProfile.dpiStages[onboardProfile.shiftDpiIndex - 1]
        ) {
          return `DPI Shift · ${onboardProfile.dpiStages[onboardProfile.shiftDpiIndex - 1]}`;
        }
        return live;
      }
    }
    return btn.defaultAction;
  }

  const grouped = GROUP_ORDER.map((group) => ({
    group,
    title: GROUP_TITLES[group],
    items: buttons.filter((b) => b.group === group),
  })).filter((g) => g.items.length > 0);

  return (
    <div
      className={"mpStage" + (connected ? " live" : "")}
      data-mouse-form={form}
      role="region"
      aria-label="Interactive mouse button mapper"
    >
      {/* Left: Clean unobstructed mouse silhouette with direct glowing button zones */}
      <div className="mpPreview">
        <div className="mpDiagram">
          <svg
            viewBox="0 0 180 264"
            width="180"
            height="264"
            className="mpSvg"
            role="img"
            aria-label={`${model ?? "Mouse"} top-down button diagram`}
          >
            <defs>
              <radialGradient id={bodyId} cx="44%" cy="28%" r="72%">
                <stop offset="0%" stopColor="#4c505a" />
                <stop offset="52%" stopColor="#2e3138" />
                <stop offset="88%" stopColor="#1e2026" />
                <stop offset="100%" stopColor="#14161a" />
              </radialGradient>
              <linearGradient id={gripId} x1="0" y1="0" x2="1" y2="0.2">
                <stop offset="0%" stopColor="#14151a" />
                <stop offset="55%" stopColor="#252830" />
                <stop offset="100%" stopColor="#1a1c21" />
              </linearGradient>
              <linearGradient id={rimId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.3" />
                <stop offset="50%" stopColor="#ffffff" stopOpacity="0.08" />
                <stop offset="100%" stopColor="#000000" stopOpacity="0.45" />
              </linearGradient>
              <linearGradient id={wheelId} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#17181c" />
                <stop offset="50%" stopColor="#707582" />
                <stop offset="100%" stopColor="#15161a" />
              </linearGradient>
              <linearGradient id={steelId} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#52565f" />
                <stop offset="36%" stopColor="#d2d7e0" />
                <stop offset="68%" stopColor="#aeb4c0" />
                <stop offset="100%" stopColor="#464a53" />
              </linearGradient>
              <radialGradient id={glowId} cx="50%" cy="46%" r="50%">
                <stop
                  offset="0%"
                  stopColor={led}
                  stopOpacity={connected ? 0.18 : 0.04}
                />
                <stop offset="70%" stopColor={led} stopOpacity="0" />
              </radialGradient>
              <filter id={dropId} x="-22%" y="-12%" width="144%" height="134%">
                <feDropShadow
                  dx="0"
                  dy="10"
                  stdDeviation="8"
                  floodColor="#000000"
                  floodOpacity="0.38"
                />
              </filter>
            </defs>

            {/* Ambient LED studio glow */}
            <ellipse cx="90" cy="128" rx="68" ry="92" fill={`url(#${glowId})`} />

            {form === "mx" && (
              <g>
                <path
                  d="M90 18 C132 18 148 44 150 104 C152 174 140 236 92 244 C64 247 45 233 32 208 C22 190 13 174 17 152 C21 134 29 118 32 94 C35 58 46 18 90 18 Z"
                  fill={`url(#${bodyId})`}
                  stroke={`url(#${rimId})`}
                  strokeWidth="1.5"
                  filter={`url(#${dropId})`}
                />
                <path
                  d="M34 110 C45 122 46 150 40 176 C35 194 42 214 55 227 L32 208 C21 190 14 174 18 152 C22 135 28 124 34 110 Z"
                  fill={`url(#${gripId})`}
                  stroke="#0f1014"
                  strokeWidth="1"
                />
                <path
                  d="M90 18 L90 96"
                  stroke="#0e0f12"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
                <path
                  d="M35 94 Q90 106 148 92"
                  fill="none"
                  stroke="#0e0f12"
                  strokeWidth="1.35"
                />
                {/* Scroll wheel (Middle Click zone) */}
                <rect
                  x="79"
                  y="32"
                  width="22"
                  height="46"
                  rx="10"
                  fill="#0f1014"
                  stroke="#ffffff18"
                  strokeWidth="1"
                />
                <rect
                  x="83"
                  y="36"
                  width="14"
                  height="38"
                  rx="6"
                  fill={`url(#${steelId})`}
                  className={zoneClass("middle")}
                  {...zoneHandlers("middle")}
                />
                {/* SmartShift toggle */}
                <rect
                  x="85"
                  y="83"
                  width="10"
                  height="16"
                  rx="4.5"
                  className={zoneClass("spine")}
                  {...zoneHandlers("spine")}
                />
                {/* Horizontal thumb wheel + Forward / Back / Gesture */}
                <rect
                  x="27"
                  y="92"
                  width="9"
                  height="24"
                  rx="3"
                  fill={`url(#${steelId})`}
                  stroke="#121317"
                  strokeWidth="1"
                />
                <rect
                  x="29"
                  y="120"
                  width="9"
                  height="16"
                  rx="2.5"
                  className={zoneClass("forward")}
                  {...zoneHandlers("forward")}
                />
                <rect
                  x="29"
                  y="140"
                  width="9"
                  height="16"
                  rx="2.5"
                  className={zoneClass("back")}
                  {...zoneHandlers("back")}
                />
                <path
                  d="M21 162 L34 159 L33 181 L20 177 Z"
                  className={zoneClass("sniper")}
                  {...zoneHandlers("sniper")}
                />
                <circle
                  cx="90"
                  cy="112"
                  r="2.2"
                  fill={led}
                  opacity={connected ? 0.95 : 0.35}
                />
              </g>
            )}

            {form === "g502" && (
              <g>
                {/* Sculpted G502 X PLUS body */}
                <path
                  d="M90 16 L122 20 C141 26 149 54 150 108 C151 172 144 232 110 248 C94 255 72 252 56 238 L26 212 C14 201 13 184 19 162 L25 130 C27 113 28 94 32 62 C37 30 56 16 90 16 Z"
                  fill={`url(#${bodyId})`}
                  stroke={`url(#${rimId})`}
                  strokeWidth="1.5"
                  filter={`url(#${dropId})`}
                />
                {/* Rubberized left thumb wing */}
                <path
                  d="M34 88 L47 104 L44 174 L54 226 L26 210 C16 200 15 184 21 162 L27 130 Z"
                  fill={`url(#${gripId})`}
                  stroke="#0f1014"
                  strokeWidth="1"
                />
                {/* Sharp geometric LMB / RMB split + facet lines */}
                <path
                  d="M90 16 L90 97"
                  stroke="#0c0d10"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <path
                  d="M35 88 L78 104 L90 97 L102 104 L148 88"
                  fill="none"
                  stroke="#0c0d10"
                  strokeWidth="1.5"
                />
                {/* G8 (Index Up) & G7 (Index Down) along outer-left edge of LMB */}
                <path
                  d="M44 35 L56 33 L55 54 L43 56 Z"
                  className={zoneClass("g8")}
                  {...zoneHandlers("g8")}
                />
                <path
                  d="M40 60 L52 58 L51 79 L39 81 Z"
                  className={zoneClass("g7")}
                  {...zoneHandlers("g7")}
                />
                {/* Left thumb side: Front magnetic DPI-Shift / Sniper paddle -> G5 Forward -> G4 Back */}
                <path
                  d="M21 101 L35 99 L34 120 L20 117 Z"
                  className={zoneClass("sniper")}
                  {...zoneHandlers("sniper")}
                />
                <rect
                  x="30"
                  y="128"
                  width="9.5"
                  height="21"
                  rx="2.5"
                  className={zoneClass("forward")}
                  {...zoneHandlers("forward")}
                />
                <rect
                  x="32"
                  y="156"
                  width="9.5"
                  height="21"
                  rx="2.5"
                  className={zoneClass("back")}
                  {...zoneHandlers("back")}
                />
                {/* Dual-mode scroll wheel recessed bay */}
                <rect
                  x="79"
                  y="37"
                  width="22"
                  height="48"
                  rx="9"
                  fill="#0e0f13"
                  stroke="#ffffff18"
                  strokeWidth="1"
                />
                {/* Middle Click zone on scroll wheel */}
                <rect
                  x="83"
                  y="41"
                  width="14"
                  height="40"
                  rx="5.5"
                  fill={`url(#${wheelId})`}
                  className={zoneClass("middle")}
                  {...zoneHandlers("middle")}
                />
                <g
                  stroke="#0e0f12"
                  strokeWidth="1.15"
                  opacity="0.55"
                  pointerEvents="none"
                >
                  <line x1="85" y1="48" x2="95" y2="48" />
                  <line x1="85" y1="54.5" x2="95" y2="54.5" />
                  <line x1="85" y1="61" x2="95" y2="61" />
                  <line x1="85" y1="67.5" x2="95" y2="67.5" />
                  <line x1="85" y1="74" x2="95" y2="74" />
                </g>
                {/* Tilt Left / Tilt Right chevron zones flanking the scroll wheel */}
                <path
                  d="M75 53 L66 61 L75 69 Z"
                  className={zoneClass("tiltLeft")}
                  {...zoneHandlers("tiltLeft")}
                />
                <path
                  d="M105 53 L114 61 L105 69 Z"
                  className={zoneClass("tiltRight")}
                  {...zoneHandlers("tiltRight")}
                />
                {/* Mechanical free-spin latch (non-programmable) */}
                <rect
                  x="86.5"
                  y="89"
                  width="7"
                  height="8"
                  rx="2"
                  fill="#191b21"
                  stroke="#ffffff1a"
                  strokeWidth="0.8"
                />
                {/* G9 Profile / Top Mode button */}
                <rect
                  x="85"
                  y="102"
                  width="10"
                  height="15"
                  rx="3"
                  className={zoneClass("spine")}
                  {...zoneHandlers("spine")}
                />
                {/* Iconic G502 X PLUS angular LIGHTSYNC Y-chevron strip */}
                <path
                  d="M56 127 L90 139 L124 127"
                  fill="none"
                  stroke={led}
                  strokeOpacity={connected ? 0.9 : 0.24}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  pointerEvents="none"
                />
                <line
                  x1="90"
                  y1="139"
                  x2="90"
                  y2="150"
                  stroke={led}
                  strokeOpacity={connected ? 0.72 : 0.18}
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  pointerEvents="none"
                />
                {isG502X ? (
                  <circle
                    cx="90"
                    cy="124"
                    r="1.8"
                    fill={led}
                    opacity={connected ? 0.95 : 0.3}
                  />
                ) : (
                  <>
                    <rect
                      x="52"
                      y="142"
                      width="7"
                      height="2.2"
                      rx="1"
                      fill={dpiDots >= 3 ? led : "#363943"}
                    />
                    <rect
                      x="52"
                      y="148"
                      width="7"
                      height="2.2"
                      rx="1"
                      fill={dpiDots >= 2 ? led : "#363943"}
                    />
                    <rect
                      x="52"
                      y="154"
                      width="7"
                      height="2.2"
                      rx="1"
                      fill={dpiDots >= 1 ? led : "#363943"}
                    />
                  </>
                )}
              </g>
            )}

            {form === "esports" && (
              <g>
                <path
                  d="M90 18 C128 18 144 40 142 96 C140 126 146 158 141 198 C135 234 116 250 90 250 C64 250 45 234 39 198 C34 158 40 126 38 96 C36 40 52 18 90 18 Z"
                  fill={`url(#${bodyId})`}
                  stroke={`url(#${rimId})`}
                  strokeWidth="1.5"
                  filter={`url(#${dropId})`}
                />
                <path
                  d="M90 18 L90 96"
                  stroke="#0d0e11"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                />
                <path
                  d="M38 92 Q90 102 142 92"
                  fill="none"
                  stroke="#0d0e11"
                  strokeWidth="1.3"
                />
                <rect
                  x="34"
                  y="94"
                  width="8"
                  height="22"
                  rx="2.5"
                  className={zoneClass("forward")}
                  {...zoneHandlers("forward")}
                />
                <rect
                  x="35"
                  y="124"
                  width="8"
                  height="22"
                  rx="2.5"
                  className={zoneClass("back")}
                  {...zoneHandlers("back")}
                />
                <rect
                  x="80"
                  y="40"
                  width="20"
                  height="46"
                  rx="9"
                  fill="#0e0f13"
                  stroke="#ffffff18"
                  strokeWidth="1"
                />
                <rect
                  x="83.5"
                  y="44"
                  width="13"
                  height="38"
                  rx="5.5"
                  fill={`url(#${wheelId})`}
                  className={zoneClass("middle")}
                  {...zoneHandlers("middle")}
                />
                <circle
                  cx="90"
                  cy="104"
                  r="2.4"
                  fill={led}
                  opacity={connected ? 0.95 : 0.3}
                />
              </g>
            )}

            {/* Subtle laser-etched heel mark */}
            <text
              x="90"
              y="226"
              textAnchor="middle"
              fill="#ffffff"
              fillOpacity="0.28"
              fontSize="8.5"
              fontFamily="Consolas, monospace"
              letterSpacing="2.2"
              pointerEvents="none"
            >
              {badgeText}
            </text>
          </svg>

          <div
            className={
              "mpPreviewCaption" +
              (pressedCid != null ? " live" : focusButton ? " active" : "")
            }
          >
            {focusButton ? (
              <>
                <span className="mpPreviewBadge">{focusButton.badge}</span>
                <span>{focusButton.label}</span>
              </>
            ) : (
              <span>Hover or click a button</span>
            )}
          </div>
        </div>
      </div>

      {/* Right: Clean grouped tactile button rows showing real hardware & custom actions */}
      <div className="mpList" role="list" aria-label="Mouse programmable buttons">
        {grouped.map(({ group, title, items }) => (
          <div key={group} className="mpGroup">
            <span className="mpGroupLabel">{title}</span>
            <div className="mpGroupRows">
              {items.map((btn) => {
                const binding = bindingMap.get(btn.ctrl.cid);
                const hwAction = hardwareActionFor(btn);
                const summary = summarizePinBinding(
                  binding,
                  hwAction,
                  pages,
                  targets,
                );
                const isSelected = selectedCid === btn.ctrl.cid;
                const isPressed = pressedCid === btn.ctrl.cid;
                const isHovered = hoveredCid === btn.ctrl.cid;

                return (
                  <button
                    key={btn.ctrl.cid}
                    type="button"
                    role="listitem"
                    className={
                      "mpRow" +
                      (summary.bound ? " bound" : "") +
                      (isHovered ? " hovered" : "") +
                      (isSelected ? " selected" : "") +
                      (isPressed ? " pressed" : "")
                    }
                    data-callout-cid={btn.ctrl.cid}
                    aria-pressed={isSelected}
                    aria-label={`${btn.ctrl.name} · ${summary.full}`}
                    title={`${btn.ctrl.name} (${formatCid(btn.ctrl.cid)}) · ${summary.full}`}
                    onClick={() => onSelectCid(btn.ctrl)}
                    onMouseEnter={() => setHoveredCid(btn.ctrl.cid)}
                    onMouseLeave={() =>
                      setHoveredCid((cur) =>
                        cur === btn.ctrl.cid ? null : cur,
                      )
                    }
                  >
                    <span className="mpPinBadge">{btn.badge}</span>
                    <span className="mpRowName">{btn.label}</span>
                    <span className="mpRowAction">{summary.short}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
