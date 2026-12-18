import { useEffect, useState } from "react";
import { Activity } from "lucide-react";
import type { Face } from "./model";

export type MouseProfileInfo = {
  index: number;
  enabled: boolean;
  active: boolean;
  reportRateHz: number | null;
  dpiStages: number[];
  defaultDpiIndex: number;
  shiftDpiIndex: number;
  buttons: string[];
  shiftButtons: string[];
};
export type WheelSettingsInfo = {
  hasSmartShift: boolean;
  smartShiftMode: string | null;
  smartShiftThreshold: number | null;
  supportsTorque: boolean;
  torque: number | null;
  hasInvertScroll: boolean;
  scrollInverted: boolean | null;
  hasThumbInvert: boolean;
  thumbInverted: boolean | null;
};
export type EasySwitchInfo = {
  hostCount: number;
  currentHost: number;
};
export type MouseRgbInfo = {
  supported: boolean;
  zoneCount: number;
  effect: "Off" | "Fixed" | "Breathing" | "Cycle" | string;
  color: string;
  brightness: number;
  speedMs: number;
};
export type MouseControlInfo = {
  cid: number;
  name: string;
  divertable: boolean;
  isPrimaryClick: boolean;
};
export type MouseDetails = {
  transport: string;
  firmware: string | null;
  batteryLevel: string | null;
  dpiMin: number | null;
  dpiMax: number | null;
  dpiStep: number | null;
  dpiList: number[] | null;
  reportRateHz: number | null;
  supportedReportRates: number[];
  mode: string | null;
  profileCount: number | null;
  buttonCount: number | null;
  activeProfile: number | null;
  canEditOnboard: boolean;
  profiles: MouseProfileInfo[];
  features: string[];
  vendor?: string;
  canSetPollingRate?: boolean;
  wheel?: WheelSettingsInfo | null;
  easySwitch?: EasySwitchInfo | null;
  extraControls?: string[] | null;
  controls?: MouseControlInfo[] | null;
  rgb?: MouseRgbInfo | null;
};
export type BluetoothBatteryInfo = {
  name: string;
  battery: number;
};
export type BatteryPoint = {
  at: number;
  percent: number;
  charging: boolean;
};
export type BatteryHistorySnapshot = {
  points: BatteryPoint[];
  ratePerHour: number | null;
  estimatedMinutes: number | null;
};
export type Accessories = {
  light?: {
    address: string;
    on: boolean;
    brightness: number;
    kelvin: number;
  } | null;
  mouse?: {
    battery: number | null;
    dpi: number | null;
    canSetDpi: boolean;
    name?: string | null;
    charging?: boolean | null;
    details?: MouseDetails | null;
  } | null;
  batteryHistory?: BatteryHistorySnapshot | null;
  bluetooth?: BluetoothBatteryInfo[];
};
export type Snapshot = Accessories & {
  cpu: number | null;
  ram: number | null;
  volume: number | null;
  muted: boolean | null;
  micMuted: boolean | null;
  app: string | null;
  statuses?: Record<
    string,
    { text: string; gauge?: number | null; stale?: boolean }
  > | null;
};

const widgets = {
  clock: "Clock",
  cpu: "CPU usage",
  ram: "Memory usage",
  volume: "Volume",
  mic: "Microphone mute",
  light: "Key Light",
  battery: "Mouse battery",
  dpi: "Mouse DPI",
  status: "Status file",
} as const;
type Widget = keyof typeof widgets;
const reserved = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

export function WidgetPicker({
  face,
  update,
}: {
  face: Face;
  update: (patch: Partial<Face>) => void;
}) {
  return (
    <div className="widgetPicker">
      <label>
        <Activity aria-hidden /> Live display
        <select
          aria-label="Live display"
          value={face.widget ?? ""}
          onChange={(e) =>
            update({
              widget: (e.target.value || undefined) as Widget | undefined,
              channel:
                e.target.value === "status"
                  ? (face.channel ?? "subway")
                  : undefined,
            })
          }
        >
          <option value="">Off</option>
          {Object.entries(widgets).map(([value, title]) => (
            <option key={value} value={value}>
              {title}
            </option>
          ))}
        </select>
      </label>
      {face.widget === "status" ? (
        <div className="statusChannel">
          <label>
            Channel
            <input
              aria-label="Status channel"
              placeholder="subway"
              value={face.channel ?? ""}
              maxLength={40}
              spellCheck={false}
              onChange={(e) =>
                update({
                  channel: e.target.value
                    .toLowerCase()
                    .replace(/[^a-z0-9_-]/g, ""),
                })
              }
            />
          </label>
          {!face.channel || reserved.test(face.channel) ? (
            <small>
              Enter a channel name such as subway. Use letters, digits, hyphens
              or underscores. Windows device names are reserved.
            </small>
          ) : (
            <small>
              Write UTF-8 JSON to this local file
              <code>
                {"%LOCALAPPDATA%\\Decksmith\\status\\" + face.channel + ".json"}
              </code>
              <code>{'{"text":"5 min","ttlSeconds":90}'}</code>
              Decksmith reads the file while this page is visible. Run your
              script separately.
            </small>
          )}
        </div>
      ) : (
        face.widget && (
          <small>
            {["light", "battery", "dpi"].includes(face.widget)
              ? "Connect in Devices → Light & mouse to see live readings."
              : face.widget === "mic"
                ? "Shows the default microphone’s Windows mute switch. No sound is recorded."
                : face.widget === "volume"
                  ? "Shows the default Windows playback level and mute state."
                  : "Replaces the icon while keeping the key’s actions."}
          </small>
        )
      )}
    </div>
  );
}

export type Reading = {
  caption: string;
  value: string;
  gauge?: number;
  muted?: boolean;
  detail?: string;
};

const day = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
});
const digits = (n: number) => String(n).padStart(2, "0");
export function readout(
  kind: Widget,
  snapshot?: Snapshot,
  now = new Date(),
  channel?: string,
): Reading {
  if (kind === "status") {
    if (!channel || reserved.test(channel))
      return { caption: "STATUS", value: "Set name", detail: "Channel" };
    const caption = channel.slice(0, 12).toUpperCase();
    const values = snapshot?.statuses;
    const item =
      values && Object.hasOwn(values, channel) ? values[channel] : undefined;
    if (!item) return { caption, value: "Waiting", detail: "Check file" };
    if (item.stale)
      return { caption, value: "Stale", detail: "Refresh file", muted: true };
    return { caption, value: item.text, gauge: item.gauge ?? undefined };
  }
  if (kind === "clock") {
    return {
      caption: "CLOCK",
      detail: day.format(now),
      value: digits(now.getHours()) + ":" + digits(now.getMinutes()),
    };
  }
  if (kind === "mic") {
    const muted = snapshot?.micMuted;
    return {
      caption: "MIC",
      value: muted == null ? "N/A" : muted ? "Muted" : "Unmuted",
      muted: muted ?? undefined,
    };
  }
  if (kind === "light") {
    const light = snapshot?.light;
    if (!light) return { caption: "KEY LIGHT", value: "Offline" };
    return light.on
      ? {
          caption: "KEY LIGHT",
          value: light.brightness + "%",
          detail: light.kelvin + " K",
        }
      : { caption: "KEY LIGHT", value: "Off" };
  }
  if (kind === "battery" || kind === "dpi") {
    const caption = kind === "battery" ? "MOUSE" : "DPI";
    const mouse = snapshot?.mouse;
    if (!mouse) return { caption, value: "Offline" };
    const value = mouse[kind];
    if (value == null) return { caption, value: "N/A" };
    return kind === "battery"
      ? {
          caption,
          value: value + "%",
          gauge: value,
          detail: mouse.charging ? "CHARGING" : undefined,
        }
      : { caption, value: String(value) };
  }
  const percent = snapshot?.[kind];
  const muted = kind === "volume" && !!snapshot?.muted;
  const caption = kind.toUpperCase();
  if (percent == null || !Number.isFinite(percent))
    return { caption, value: "—" };
  const gauge = Math.max(0, Math.min(100, Math.round(percent)));
  return {
    caption,
    value: gauge + "%",
    gauge,
    muted,
    detail: muted ? "MUTED" : undefined,
  };
}

// Schedule only the next minute boundary. A throttled background window
// always reads wall time again rather than counting timer callbacks.
export function useReading(
  kind?: Widget,
  snapshot?: Snapshot,
  channel?: string,
) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (kind !== "clock") return;
    let timer: number;
    function schedule() {
      timer = window.setTimeout(
        () => {
          tick((n) => n + 1);
          schedule();
        },
        60005 - (Date.now() % 60000),
      );
    }
    schedule();
    return () => window.clearTimeout(timer);
  }, [kind]);
  return kind ? readout(kind, snapshot, new Date(), channel) : undefined;
}

// All dimensions are in physical LCD pixels. Reserve the same three rows
// across meters, so the numbers stay aligned even as devices come and go.
export function drawReading(
  ctx: CanvasRenderingContext2D,
  reading: Reading,
  label: string,
  tint: string,
  family: string,
) {
  const { caption, value, gauge, muted, detail } = reading;
  const ink = muted ? "#ff8478" : tint;
  const middle = caption === "MIC" ? 42 : 35;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = ink;
  ctx.font = "660 10px " + family;
  ctx.fillText(label || caption, 36, middle - 20, 54);
  ctx.fillStyle = "#fafbfc";
  ctx.font = "670 " + (value.length > 5 ? 14 : 20) + "px " + family;
  ctx.fillText(value, 36, middle + 1, 62);
  if (detail) {
    ctx.font = "600 9px " + family;
    ctx.fillStyle = muted ? ink : "#d6d8df";
    ctx.fillText(detail, 36, 56, 61);
  } else if (gauge !== undefined) {
    ctx.fillStyle = "#ffffff27";
    ctx.fillRect(10, 54, 52, 4);
    ctx.fillStyle = ink;
    ctx.fillRect(10, 54, (52 * gauge) / 100, 4);
  }
}
