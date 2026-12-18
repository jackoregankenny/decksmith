import { useId } from "react";
import {
  describeStep,
  fader,
  lightCommands,
  type MouseBinding,
  type Page,
  type Step,
  type TargetMap,
} from "./model";

export type MousePinControl = {
  cid: number;
  name: string;
  divertable: boolean;
  isPrimaryClick: boolean;
};

type MouseFormFactor = "g502" | "mx" | "esports";

type PinSlot = {
  x: number;
  y: number;
  badge: string;
  side: "left" | "right";
  /** Optional vertical elbow exit (in % of 280 height) so leader lines never cross. */
  exitY?: number;
};

type PlacedPin = PinSlot & {
  ctrl: MousePinControl;
  overflow?: boolean;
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

function formatCid(cid: number): string {
  return "0x" + cid.toString(16).toUpperCase().padStart(4, "0");
}

function shortControlLabel(name: string): string {
  return name
    .replace(/^DPI Shift\s*\/\s*Sniper$/i, "Thumb Sniper")
    .replace(/^Wheel Tilt Left$/i, "Tilt Left")
    .replace(/^Wheel Tilt Right$/i, "Tilt Right")
    .replace(/^SmartShift Toggle$/i, "SmartShift")
    .replace(/^Thumb\s*\/\s*Gesture$/i, "Thumb Gesture")
    .trim();
}

function shortStepSummary(
  step: Step,
  pages: Page[],
  targets: TargetMap,
): string {
  switch (step.kind) {
    case "light": {
      if (step.value === "toggle") return "Key Light";
      if (step.value === "on") return "Key Light On";
      if (step.value === "off") return "Key Light Off";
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
  pages: Page[],
  targets: TargetMap,
): { short: string; full: string; bound: boolean } {
  if (!binding) {
    return { short: "Native", full: "Native (unbound)", bound: false };
  }
  if (binding.mode === "holdDpi") {
    const dpi = binding.holdDpi ?? 800;
    return {
      short: `Hold ${dpi} DPI`,
      full: `Hold → ${dpi} DPI`,
      bound: true,
    };
  }
  const steps = binding.steps ?? [];
  if (steps.length === 0) {
    return { short: "No actions", full: "No actions assigned", bound: true };
  }
  const first = shortStepSummary(steps[0], pages, targets);
  const short = steps.length > 1 ? `${first} +${steps.length - 1}` : first;
  const full =
    pages.length > 0 || Object.keys(targets).length > 0
      ? steps.map((s) => describeStep(s, pages, targets)).join(" → ")
      : short;
  return { short, full, bound: true };
}

function overflowBadge(ctrl: MousePinControl, index: number): string {
  if (ctrl.cid === 0x010e || /g-?shift/i.test(ctrl.name)) return "GS";
  if (ctrl.cid === 0x00d7 || /easy-?switch/i.test(ctrl.name)) return "ES";
  const gMatch = /\b(G\d{1,2})\b/i.exec(ctrl.name);
  if (gMatch) return gMatch[1].toUpperCase();
  return `B${index + 1}`;
}

function resolveKnownSlot(
  ctrl: MousePinControl,
  presentCids: Set<number>,
): PinSlot | null {
  switch (ctrl.cid) {
    case 0x0112:
    case 0x0113:
    case 0x00c3:
      return { x: 24, y: 54, badge: "SN", side: "left" };
    case 0x0056:
      return { x: 26, y: 38, badge: "F", side: "left" };
    case 0x0053:
      return { x: 27, y: 66, badge: "B", side: "left" };
    case 0x0101:
    case 0x00ff:
      return { x: 34, y: 22, badge: "G8", side: "left" };
    case 0x0100:
    case 0x00fe:
      return { x: 32, y: 31, badge: "G7", side: "left" };
    case 0x0052:
      return { x: 50, y: 26, badge: "M", side: "right", exitY: 14 };
    case 0x005b:
      return { x: 41, y: 26, badge: "◄", side: "left", exitY: 13 };
    case 0x005d:
      return { x: 59, y: 26, badge: "►", side: "right" };
    case 0x00c4:
      // Generic fallback may tag 0x00c4 as "DPI Shift / Sniper" when no dedicated sniper CID exists.
      if (
        /sniper|shift/i.test(ctrl.name) &&
        !presentCids.has(0x0112) &&
        !presentCids.has(0x0113) &&
        !presentCids.has(0x00c3)
      ) {
        return { x: 24, y: 54, badge: "SN", side: "left" };
      }
      return { x: 50, y: 40, badge: "P", side: "right" };
    case 0x00fd:
      if (
        /dpi\s*up/i.test(ctrl.name) &&
        !presentCids.has(0x0101) &&
        !presentCids.has(0x00ff)
      ) {
        return { x: 34, y: 22, badge: "G8", side: "left" };
      }
      return { x: 50, y: 40, badge: "P", side: "right" };
    case 0x0104:
      return { x: 50, y: 40, badge: "P", side: "right" };
    case 0x00fc:
      if (
        /dpi\s*down/i.test(ctrl.name) &&
        !presentCids.has(0x0100) &&
        !presentCids.has(0x00fe)
      ) {
        return { x: 32, y: 31, badge: "G7", side: "left" };
      }
      return null;
    default:
      return null;
  }
}

function layoutMousePins(controls: MousePinControl[]): PlacedPin[] {
  const seen = new Set<number>();
  const divertable: MousePinControl[] = [];
  for (const ctrl of controls) {
    if (!ctrl.divertable || ctrl.isPrimaryClick || seen.has(ctrl.cid)) continue;
    seen.add(ctrl.cid);
    divertable.push(ctrl);
  }

  const presentCids = new Set(divertable.map((c) => c.cid));
  const placed: PlacedPin[] = [];
  const overflowControls: MousePinControl[] = [];

  for (const ctrl of divertable) {
    const slot = resolveKnownSlot(ctrl, presentCids);
    const collides =
      slot != null &&
      placed.some(
        (p) => Math.abs(p.x - slot.x) < 4 && Math.abs(p.y - slot.y) < 4,
      );
    if (slot && !collides) {
      placed.push({ ...slot, ctrl });
    } else {
      overflowControls.push(ctrl);
    }
  }

  if (overflowControls.length > 0) {
    const count = overflowControls.length;
    const startY = count <= 3 ? 54 : 48;
    const endY = Math.min(86, startY + (count - 1) * 12);
    overflowControls.forEach((ctrl, idx) => {
      const y =
        count === 1
          ? startY
          : startY + (idx / (count - 1)) * (endY - startY);
      placed.push({
        ctrl,
        x: 84,
        y: Math.round(y * 10) / 10,
        badge: overflowBadge(ctrl, idx),
        side: "right",
        overflow: true,
      });
    });
  }

  return placed;
}

export function MousePinMap({
  model,
  vendor,
  connected,
  charging,
  activeDpi,
  controls,
  bindings,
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

  const form = resolveMouseForm(model, vendor);
  const pins = layoutMousePins(controls);

  const bindingMap = new Map<number, MouseBinding>();
  for (const b of bindings) bindingMap.set(b.cid, b);

  const leftPins = pins
    .filter((p) => p.side === "left")
    .sort((a, b) => (a.exitY ?? a.y) - (b.exitY ?? b.y));
  const rightPins = pins
    .filter((p) => p.side === "right")
    .sort((a, b) => (a.exitY ?? a.y) - (b.exitY ?? b.y));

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
    : /g502/i.test(model ?? "")
      ? "G502"
      : (vendor || "HID").toUpperCase();

  function renderCallout(pin: PlacedPin) {
    const binding = bindingMap.get(pin.ctrl.cid);
    const summary = summarizePinBinding(binding, pages, targets);
    const isSelected = selectedCid === pin.ctrl.cid;
    const isPressed = pressedCid === pin.ctrl.cid;

    return (
      <button
        key={pin.ctrl.cid}
        type="button"
        role="listitem"
        className={
          "mpCallout" +
          (summary.bound ? " bound" : "") +
          (isSelected ? " selected" : "") +
          (isPressed ? " pressed" : "")
        }
        data-callout-cid={pin.ctrl.cid}
        aria-pressed={isSelected}
        aria-label={`${pin.ctrl.name} · ${summary.full}`}
        title={`${pin.ctrl.name} (${formatCid(pin.ctrl.cid)}) · ${summary.full}`}
        onClick={() => onSelectCid(pin.ctrl)}
      >
        <span className="mpPinBadge">{pin.badge}</span>
        <span className="mpCalloutMeta">
          <strong>{shortControlLabel(pin.ctrl.name)}</strong>
          <small>{summary.short}</small>
        </span>
      </button>
    );
  }

  return (
    <div
      className={"mpStage" + (connected ? " live" : "")}
      data-mouse-form={form}
      role="region"
      aria-label="Interactive mouse button schematic"
    >
      <div
        className="mpCalloutCol left"
        role="list"
        aria-label="Left side mouse buttons"
      >
        {leftPins.map(renderCallout)}
      </div>

      <div className="mpDiagram">
        <svg
          viewBox="0 0 200 280"
          width="200"
          height="280"
          className="mpSvg"
          style={{ display: "block", width: "100%", height: "auto" }}
          aria-hidden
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
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.32" />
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
                stopOpacity={connected ? 0.2 : 0.04}
              />
              <stop offset="70%" stopColor={led} stopOpacity="0" />
            </radialGradient>
            <filter id={dropId} x="-22%" y="-12%" width="144%" height="134%">
              <feDropShadow
                dx="0"
                dy="10"
                stdDeviation="8"
                floodColor="#000000"
                floodOpacity="0.34"
              />
            </filter>
          </defs>

          {/* Subtle precision CAD blueprint datum lines & registration ticks */}
          <g stroke="#8c919e" strokeOpacity="0.18" strokeWidth="0.75">
            <line
              x1="100"
              y1="8"
              x2="100"
              y2="272"
              strokeDasharray="2 4"
            />
            <line
              x1="14"
              y1="72.8"
              x2="186"
              y2="72.8"
              strokeDasharray="2 4"
            />
            <path d="M8 14 L8 8 L14 8" fill="none" />
            <path d="M186 8 L192 8 L192 14" fill="none" />
            <path d="M8 266 L8 272 L14 272" fill="none" />
            <path d="M186 272 L192 272 L192 266" fill="none" />
          </g>

          {/* Soft ambient LED studio halo */}
          <ellipse cx="100" cy="136" rx="72" ry="96" fill={`url(#${glowId})`} />

          {/* Leader callout connector lines behind pins */}
          <g fill="none">
            {pins.map((pin) => {
              const px = pin.x * 2;
              const py = pin.y * 2.8;
              const isSelected = selectedCid === pin.ctrl.cid;
              const isPressed = pressedCid === pin.ctrl.cid;
              const isBound = bindingMap.has(pin.ctrl.cid);
              const edgeX = pin.side === "left" ? 3 : 197;
              const strokeColor =
                isPressed || isSelected || isBound ? "#ff5422" : "#8c919e";
              const strokeOpacity = isPressed
                ? 0.96
                : isSelected
                  ? 0.88
                  : isBound
                    ? 0.45
                    : 0.3;
              const strokeWidth = isPressed ? 1.7 : isSelected ? 1.4 : 0.95;

              const exitY = pin.exitY != null ? pin.exitY * 2.8 : py;
              const pathD =
                pin.exitY != null
                  ? `M${px.toFixed(1)},${py.toFixed(1)} L${px.toFixed(1)},${exitY.toFixed(1)} L${edgeX},${exitY.toFixed(1)}`
                  : `M${px.toFixed(1)},${py.toFixed(1)} L${edgeX},${py.toFixed(1)}`;

              return (
                <g key={pin.ctrl.cid}>
                  <path
                    d={pathD}
                    stroke={strokeColor}
                    strokeOpacity={strokeOpacity}
                    strokeWidth={strokeWidth}
                    strokeDasharray={
                      isPressed || isSelected || isBound ? undefined : "2.5 2.5"
                    }
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <circle
                    cx={edgeX}
                    cy={exitY}
                    r={isSelected || isPressed ? 2.2 : 1.5}
                    fill={strokeColor}
                    fillOpacity={Math.min(1, strokeOpacity + 0.2)}
                  />
                </g>
              );
            })}
          </g>

          {/* Authentic Form-Factor Top-Down Mouse Schematic */}
          {form === "mx" && (
            <g>
              {/* Sculpted MX Master 3S body with ergonomic thumb saddle */}
              <path
                d="M100 26 C142 26 158 54 160 118 C162 190 148 250 102 258 C74 261 54 247 42 222 C31 203 24 186 28 162 C32 142 40 124 44 98 C48 60 58 26 100 26 Z"
                fill={`url(#${bodyId})`}
                stroke={`url(#${rimId})`}
                strokeWidth="1.5"
                filter={`url(#${dropId})`}
              />
              {/* Ergonomic thumb rest saddle */}
              <path
                d="M46 116 C56 130 57 160 51 186 C46 206 52 226 65 240 L42 222 C31 203 25 186 29 162 C33 144 39 131 46 116 Z"
                fill={`url(#${gripId})`}
                stroke="#0f1014"
                strokeWidth="1"
              />
              <g stroke="#ffffff" strokeOpacity="0.06" strokeWidth="1">
                <line x1="33" y1="162" x2="47" y2="156" />
                <line x1="31" y1="173" x2="48" y2="166" />
                <line x1="32" y1="184" x2="48" y2="177" />
                <line x1="35" y1="195" x2="49" y2="188" />
              </g>
              {/* LMB / RMB split */}
              <path
                d="M100 26 L100 103"
                stroke="#0e0f12"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
              <path
                d="M46 102 Q100 114 158 100"
                fill="none"
                stroke="#0e0f12"
                strokeWidth="1.35"
              />
              {/* MagSpeed machined stainless-steel scroll wheel centered at (100, 72.8) */}
              <rect
                x="89"
                y="49"
                width="22"
                height="48"
                rx="10"
                fill="#0f1014"
                stroke="#ffffff18"
                strokeWidth="1"
              />
              <rect
                x="93"
                y="53"
                width="14"
                height="40"
                rx="6"
                fill={`url(#${steelId})`}
              />
              <g stroke="#2a2d34" strokeWidth="1" opacity="0.55">
                <line x1="95" y1="61" x2="105" y2="61" />
                <line x1="95" y1="67" x2="105" y2="67" />
                <line x1="95" y1="73" x2="105" y2="73" />
                <line x1="95" y1="79" x2="105" y2="79" />
                <line x1="95" y1="85" x2="105" y2="85" />
              </g>
              {/* SmartShift button centered at (100, 112) */}
              <rect
                x="96"
                y="104"
                width="8"
                height="16"
                rx="4"
                fill="#22242b"
                stroke="#ffffff22"
                strokeWidth="0.9"
              />
              {/* Horizontal thumb wheel + side buttons + thumb gesture zone */}
              <rect
                x="41"
                y="116"
                width="9"
                height="24"
                rx="3"
                fill={`url(#${steelId})`}
                stroke="#121317"
                strokeWidth="1"
              />
              <rect
                x="47"
                y="98"
                width="8"
                height="16"
                rx="2.5"
                fill="#22242b"
                stroke="#ffffff20"
                strokeWidth="0.9"
              />
              <path
                d="M41 144 L52 142 L51 161 L40 158 Z"
                fill="#242730"
                stroke="#ffffff24"
                strokeWidth="0.9"
              />
              <rect
                x="48"
                y="175"
                width="8"
                height="18"
                rx="2.5"
                fill="#22242b"
                stroke="#ffffff20"
                strokeWidth="0.9"
              />
              {/* Discreet status LED */}
              <circle
                cx="100"
                cy="132"
                r="2.2"
                fill={led}
                opacity={connected ? 0.95 : 0.35}
              />
            </g>
          )}

          {form === "g502" && (
            <g>
              {/* Sculpted G502 X PLUS angular silhouette with left thumb wing */}
              <path
                d="M100 24 L132 28 C151 34 159 62 160 116 C161 180 154 240 120 256 C104 263 82 260 66 246 L36 220 C25 210 24 195 31 174 L37 148 C40 130 40 106 43 72 C47 38 66 24 100 24 Z"
                fill={`url(#${bodyId})`}
                stroke={`url(#${rimId})`}
                strokeWidth="1.5"
                filter={`url(#${dropId})`}
              />
              {/* Rubberized left thumb wing */}
              <path
                d="M46 96 L58 114 L53 176 L64 234 L36 218 C27 209 26 195 32 174 L38 146 Z"
                fill={`url(#${gripId})`}
                stroke="#0f1014"
                strokeWidth="1"
              />
              {/* Sharp geometric LMB / RMB split + facet lines */}
              <path
                d="M100 24 L100 105"
                stroke="#0c0d10"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M46 102 L90 116 L100 107 L112 116 L158 100"
                fill="none"
                stroke="#0c0d10"
                strokeWidth="1.5"
              />
              <path
                d="M58 116 L96 135 L142 115"
                fill="none"
                stroke="#ffffff"
                strokeOpacity="0.06"
                strokeWidth="1"
              />
              {/* G8 (68, 61.6) & G7 (64, 86.8) index triggers */}
              <g fill="#23262e" stroke="#ffffff26" strokeWidth="1">
                <path d="M62 52 L73 50 L72 71 L61 73 Z" />
                <path d="M58 77 L69 75 L68 96 L57 98 Z" />
                {/* Forward (52, 106.4), Sniper paddle (48, 151.2), Back (54, 184.8) */}
                <rect x="47" y="97" width="9" height="19" rx="2.5" />
                <path d="M41 141 L53 138 L52 163 L40 159 Z" />
                <rect x="49" y="175" width="9" height="19" rx="2.5" />
              </g>
              {/* Scroll wheel recessed bay centered at (100, 72.8) */}
              <rect
                x="89"
                y="49"
                width="22"
                height="48"
                rx="9"
                fill="#0e0f13"
                stroke="#ffffff18"
                strokeWidth="1"
              />
              <rect
                x="93"
                y="53"
                width="14"
                height="40"
                rx="5.5"
                fill={`url(#${wheelId})`}
              />
              <g stroke="#0e0f12" strokeWidth="1.15" opacity="0.65">
                <line x1="95" y1="60" x2="105" y2="60" />
                <line x1="95" y1="66.5" x2="105" y2="66.5" />
                <line x1="95" y1="73" x2="105" y2="73" />
                <line x1="95" y1="79.5" x2="105" y2="79.5" />
                <line x1="95" y1="86" x2="105" y2="86" />
              </g>
              {/* Top spine DPI Cycle / Profile button centered at (100, 112) */}
              <rect
                x="95.5"
                y="104.5"
                width="9"
                height="15"
                rx="3.5"
                fill="#22242b"
                stroke="#ffffff24"
                strokeWidth="0.95"
              />
              {/* Angular Lightforce chevron LED */}
              <path
                d="M68 130 L98 140 L134 126"
                fill="none"
                stroke={led}
                strokeOpacity={connected ? 0.85 : 0.22}
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {/* 3 stacked DPI micro-LED bars */}
              <rect
                x="62"
                y="150"
                width="7"
                height="2.2"
                rx="1"
                fill={dpiDots >= 3 ? led : "#363943"}
              />
              <rect
                x="62"
                y="156"
                width="7"
                height="2.2"
                rx="1"
                fill={dpiDots >= 2 ? led : "#363943"}
              />
              <rect
                x="62"
                y="162"
                width="7"
                height="2.2"
                rx="1"
                fill={dpiDots >= 1 ? led : "#363943"}
              />
            </g>
          )}

          {form === "esports" && (
            <g>
              {/* Symmetrical ultralight esports silhouette (Viper V3 Pro / Superlight) */}
              <path
                d="M100 26 C138 26 154 48 152 104 C150 134 156 166 151 206 C145 242 126 258 100 258 C74 258 55 242 49 206 C44 166 50 134 48 104 C46 48 62 26 100 26 Z"
                fill={`url(#${bodyId})`}
                stroke={`url(#${rimId})`}
                strokeWidth="1.5"
                filter={`url(#${dropId})`}
              />
              <path
                d="M64 40 C72 36 84 35 87 40 L86 96 C76 98 64 96 60 90 Z"
                fill="#ffffff"
                fillOpacity="0.03"
              />
              <path
                d="M136 40 C128 36 116 35 113 40 L114 96 C124 98 136 96 140 90 Z"
                fill="#ffffff"
                fillOpacity="0.03"
              />
              <path
                d="M100 26 L100 104"
                stroke="#0d0e11"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
              <path
                d="M48 100 Q100 110 152 100"
                fill="none"
                stroke="#0d0e11"
                strokeWidth="1.3"
              />
              {/* Flush waist side buttons */}
              <rect
                x="45"
                y="98"
                width="6.5"
                height="19"
                rx="2.5"
                fill="#22242b"
                stroke="#ffffff22"
                strokeWidth="0.9"
              />
              <rect
                x="46"
                y="175"
                width="6.5"
                height="19"
                rx="2.5"
                fill="#22242b"
                stroke="#ffffff22"
                strokeWidth="0.9"
              />
              {/* Rubberized esports scroll wheel centered at (100, 72.8) */}
              <rect
                x="90"
                y="50"
                width="20"
                height="46"
                rx="9"
                fill="#0e0f13"
                stroke="#ffffff18"
                strokeWidth="1"
              />
              <rect
                x="93.5"
                y="54"
                width="13"
                height="38"
                rx="5.5"
                fill={`url(#${wheelId})`}
              />
              <g stroke="#0d0e11" strokeWidth="1.15" opacity="0.65">
                <line x1="95.5" y1="61" x2="104.5" y2="61" />
                <line x1="95.5" y1="67" x2="104.5" y2="67" />
                <line x1="95.5" y1="73" x2="104.5" y2="73" />
                <line x1="95.5" y1="79" x2="104.5" y2="79" />
                <line x1="95.5" y1="85" x2="104.5" y2="85" />
              </g>
              <circle
                cx="100"
                cy="112"
                r="2.4"
                fill={led}
                opacity={connected ? 0.95 : 0.3}
              />
            </g>
          )}

          {/* Restrained studio heel mark */}
          <text
            x="100"
            y="236"
            textAnchor="middle"
            fill="#ffffff"
            fillOpacity="0.28"
            fontSize="8.5"
            fontFamily="Consolas, monospace"
            letterSpacing="2.4"
          >
            {badgeText}
          </text>

          {/* Live hardware press & selection reticle rings directly on the schematic */}
          {pins.map((pin) => {
            const px = pin.x * 2;
            const py = pin.y * 2.8;
            const isSelected = selectedCid === pin.ctrl.cid;
            const isPressed = pressedCid === pin.ctrl.cid;
            if (!isSelected && !isPressed) return null;
            return (
              <g key={`ring-${pin.ctrl.cid}`}>
                {isPressed && (
                  <>
                    <circle
                      cx={px}
                      cy={py}
                      r="18.5"
                      fill="#ff5422"
                      fillOpacity="0.14"
                      stroke="#ff5422"
                      strokeOpacity="0.55"
                      strokeWidth="1.2"
                    />
                    <circle
                      cx={px}
                      cy={py}
                      r="13.5"
                      fill="none"
                      stroke="#ff5422"
                      strokeOpacity="0.9"
                      strokeWidth="1.5"
                    />
                  </>
                )}
                {isSelected && !isPressed && (
                  <circle
                    cx={px}
                    cy={py}
                    r="14.5"
                    fill="#ff5422"
                    fillOpacity="0.14"
                    stroke="#ff5422"
                    strokeOpacity="0.65"
                    strokeWidth="1.2"
                  />
                )}
              </g>
            );
          })}
        </svg>

        {/* Interactive Clickable Hotspot Pins positioned over real physical buttons */}
        {pins.map((pin) => {
          const binding = bindingMap.get(pin.ctrl.cid);
          const summary = summarizePinBinding(binding, pages, targets);
          const isSelected = selectedCid === pin.ctrl.cid;
          const isPressed = pressedCid === pin.ctrl.cid;

          return (
            <button
              key={pin.ctrl.cid}
              type="button"
              className={
                "mpPin" +
                (summary.bound ? " bound" : "") +
                (isSelected ? " selected" : "") +
                (isPressed ? " pressed" : "")
              }
              style={{
                left: `${pin.x}%`,
                top: `${pin.y}%`,
              }}
              data-pin-cid={pin.ctrl.cid}
              aria-pressed={isSelected}
              aria-label={`${pin.ctrl.name} · ${summary.full}`}
              title={`${pin.ctrl.name} (${formatCid(pin.ctrl.cid)}) · ${summary.full}`}
              onClick={() => onSelectCid(pin.ctrl)}
            >
              <span className="mpPinBadge">{pin.badge}</span>
            </button>
          );
        })}
      </div>

      <div
        className="mpCalloutCol right"
        role="list"
        aria-label="Right side and wheel mouse buttons"
      >
        {rightPins.map(renderCallout)}
      </div>
    </div>
  );
}
