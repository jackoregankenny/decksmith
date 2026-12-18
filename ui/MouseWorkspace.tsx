import { useEffect, useId, useState, type CSSProperties } from "react";
import {
  Battery,
  BatteryCharging,
  BatteryWarning,
  Check,
  ChevronDown,
  Cpu,
  Crosshair,
  Grid2X2,
  Mouse,
  Pencil,
  Plug,
  RefreshCw,
  Save,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { InputLedger, deskInputs } from "./DeskHome";
import { StepListEditor } from "./ActionEditor";
import { defaultMouseControls, MousePinMap } from "./MousePinMap";
import {
  describeStep,
  validStep,
  type Config,
  type MouseBinding,
  type Page,
  type Step,
  type TargetMap,
} from "./model";
import type { useAccessories } from "./Accessories";
import type {
  BatteryHistorySnapshot,
  MouseControlInfo,
  MouseProfileInfo,
  MouseRgbInfo,
} from "./Widgets";

const G502_BUTTON_LABELS: Record<number, string> = {
  1: "Left Click",
  2: "Right Click",
  3: "Middle Click",
  4: "Thumb Back (G4)",
  5: "Thumb Forward (G5)",
  6: "Thumb Sniper / DPI-Shift",
  7: "Index Down (G7)",
  8: "Index Up (G8)",
  9: "Wheel Tilt Left",
  10: "Wheel Tilt Right",
  11: "Top Mode (G9)",
};

const GENERIC_BUTTON_LABELS: Record<number, string> = {
  1: "Left Click",
  2: "Right Click",
  3: "Middle Click",
  4: "Side Back",
  5: "Side Forward",
  6: "Button 6",
  7: "Button 7",
  8: "Button 8",
  9: "Wheel Tilt Left",
  10: "Wheel Tilt Right",
  11: "Button 11",
};

function physicalButtonLabel(
  btnIndex: number,
  mouseName?: string | null,
): string {
  const isG502 = /g502/i.test(mouseName ?? "");
  if (isG502 && G502_BUTTON_LABELS[btnIndex]) {
    return G502_BUTTON_LABELS[btnIndex];
  }
  return GENERIC_BUTTON_LABELS[btnIndex] ?? `Button ${btnIndex}`;
}

type ActionOption = { value: string; label?: string };
type ActionGroup = { group: string; options: ActionOption[] };

const MOUSE_BUTTON_ACTION_GROUPS: ActionGroup[] = [
  {
    group: "DPI & Mouse Modes",
    options: [
      { value: "DPI Shift", label: "DPI Shift (Hold to slow)" },
      { value: "DPI Up" },
      { value: "DPI Down" },
      { value: "DPI Cycle" },
      { value: "Default DPI" },
      { value: "G-Shift" },
      { value: "Profile Cycle" },
      { value: "Profile Up" },
      { value: "Profile Down" },
      { value: "Battery Level" },
    ],
  },
  {
    group: "Mouse",
    options: [
      { value: "Left click" },
      { value: "Right click" },
      { value: "Middle click" },
      { value: "Back" },
      { value: "Forward" },
      { value: "Tilt Left" },
      { value: "Tilt Right" },
    ],
  },
  {
    group: "Media",
    options: [
      { value: "Play / Pause" },
      { value: "Mute" },
      { value: "Vol Up" },
      { value: "Vol Down" },
      { value: "Next track" },
      { value: "Prev track" },
      { value: "Stop" },
    ],
  },
  {
    group: "Shortcuts",
    options: [
      { value: "Ctrl+C" },
      { value: "Ctrl+V" },
      { value: "Ctrl+Z" },
      { value: "Ctrl+Shift+S" },
      { value: "Alt+Tab" },
      { value: "Win+D" },
      { value: "Esc" },
      { value: "Enter" },
      { value: "Space" },
      { value: "Tab" },
      { value: "Backspace" },
    ],
  },
  {
    group: "Power-User Decksmith Bridge (F13–F24)",
    options: [
      { value: "F13" },
      { value: "F14" },
      { value: "F15" },
      { value: "F16" },
      { value: "F17" },
      { value: "F18" },
      { value: "F19" },
      { value: "F20" },
    ],
  },
  {
    group: "Disabled",
    options: [{ value: "Disabled" }],
  },
];

const KNOWN_ACTION_VALUES = new Set(
  MOUSE_BUTTON_ACTION_GROUPS.flatMap((g) => g.options.map((o) => o.value)),
);

function canonicalAction(raw: string): string {
  const trimmed = raw.trim();
  if (KNOWN_ACTION_VALUES.has(trimmed)) return trimmed;
  const lower = trimmed.toLowerCase();
  for (const known of KNOWN_ACTION_VALUES) {
    if (known.toLowerCase() === lower) return known;
  }
  return trimmed;
}

type ParsedButtonRow = {
  key: string;
  keycap: string;
  btnIndex: number | null;
  physicalName: string | null;
  action: string;
  inherited?: boolean;
};

function parseButtonEntry(
  entry: string,
  mouseName?: string | null,
): ParsedButtonRow {
  const sep = entry.indexOf(": ");
  const keycap = sep >= 0 ? entry.slice(0, sep) : entry;
  const action = sep >= 0 ? entry.slice(sep + 2) : "";
  const match = /^B(\d+)$/i.exec(keycap.trim());
  const btnIndex = match ? Number(match[1]) : null;
  return {
    key: entry,
    keycap,
    btnIndex,
    physicalName:
      btnIndex != null ? physicalButtonLabel(btnIndex, mouseName) : null,
    action,
  };
}

function formatCid(cid: number): string {
  return "0x" + cid.toString(16).toUpperCase().padStart(4, "0");
}

function summarizeMouseBinding(
  binding: MouseBinding | undefined,
  pages: Page[],
  targets: TargetMap,
): { label: string; bound: boolean; mode?: MouseBinding["mode"] } {
  if (!binding) return { label: "Native (unbound)", bound: false };
  if (binding.mode === "holdDpi") {
    return {
      label: `Hold → ${binding.holdDpi ?? 800} DPI`,
      bound: true,
      mode: "holdDpi",
    };
  }
  const steps = binding.steps ?? [];
  const label = steps.length
    ? steps.map((s) => describeStep(s, pages, targets)).join(" → ")
    : "No actions assigned";
  return { label, bound: true, mode: "steps" };
}

function UnifiedMouseBindingsCard({
  model,
  vendor,
  connected,
  charging,
  controls,
  onboardProfile,
  mouseBindings,
  onSaveMouseBindings,
  activeMouseCid,
  pages,
  targets,
  currentDpi,
  dpiMin,
  dpiMax,
  dpiStep,
}: {
  model?: string | null;
  vendor?: string | null;
  connected: boolean;
  charging?: boolean;
  controls: MouseControlInfo[];
  onboardProfile?: MouseProfileInfo | null;
  mouseBindings: MouseBinding[];
  onSaveMouseBindings: (next: MouseBinding[]) => void;
  activeMouseCid?: number | null;
  pages: Page[];
  targets: TargetMap;
  currentDpi: number | null;
  dpiMin: number;
  dpiMax: number;
  dpiStep: number;
}) {
  const [editingCid, setEditingCid] = useState<number | null>(null);
  const [mode, setMode] = useState<"native" | "holdDpi" | "steps">("native");
  const [holdDpiText, setHoldDpiText] = useState<string>("800");
  const [draftSteps, setDraftSteps] = useState<Step[]>([]);

  const bindingMap = new Map<number, MouseBinding>();
  for (const b of mouseBindings) bindingMap.set(b.cid, b);

  const visibleControls: MouseControlInfo[] = (() => {
    const base =
      controls.length > 0
        ? controls.filter((c) => c.divertable && !c.isPrimaryClick)
        : defaultMouseControls(model, vendor);
    const seen = new Set(base.map((c) => c.cid));
    const extras: MouseControlInfo[] = mouseBindings
      .filter((b) => !seen.has(b.cid))
      .map((b) => ({
        cid: b.cid,
        name: b.name,
        divertable: true,
        isPrimaryClick: false,
      }));
    return [...base, ...extras];
  })();

  const holdMin = Math.max(100, dpiMin);
  const holdMax = Math.min(35000, dpiMax);
  const holdSliderMax = Math.min(holdMax, 6400);
  const holdStep = Math.max(1, dpiStep);

  function suggestedHoldDpi(): number {
    const base = currentDpi ?? 1200;
    const half = Math.round(base / 2 / holdStep) * holdStep;
    return Math.max(holdMin, Math.min(holdMax, half || holdMin));
  }

  function openEditor(ctrl: MouseControlInfo) {
    if (editingCid === ctrl.cid) {
      setEditingCid(null);
      return;
    }
    const existing = bindingMap.get(ctrl.cid);
    setEditingCid(ctrl.cid);
    if (!existing) {
      setMode("native");
      setHoldDpiText(String(suggestedHoldDpi()));
      setDraftSteps([]);
    } else if (existing.mode === "holdDpi") {
      setMode("holdDpi");
      setHoldDpiText(String(existing.holdDpi ?? suggestedHoldDpi()));
      setDraftSteps([]);
    } else {
      setMode("steps");
      setHoldDpiText(String(suggestedHoldDpi()));
      setDraftSteps(existing.steps ? existing.steps.map((s) => ({ ...s })) : []);
    }
  }

  const parsedHoldDpi = Number(holdDpiText);
  const holdDpiValid =
    /^[1-9]\d{2,4}$/.test(holdDpiText) &&
    parsedHoldDpi >= holdMin &&
    parsedHoldDpi <= holdMax;
  const holdSliderVal = Math.min(
    holdSliderMax,
    Math.max(holdMin, Number.isFinite(parsedHoldDpi) ? parsedHoldDpi : holdMin),
  );
  const holdSliderFraction =
    (holdSliderVal - holdMin) / Math.max(1, holdSliderMax - holdMin);

  const stepsValid =
    draftSteps.length > 0 &&
    draftSteps.every((s) => validStep(s, pages, targets));

  const canSave =
    mode === "native" ||
    (mode === "holdDpi" && holdDpiValid) ||
    (mode === "steps" && stepsValid);

  function commitBinding(ctrl: MouseControlInfo) {
    if (!canSave) return;
    const without = mouseBindings.filter((b) => b.cid !== ctrl.cid);
    if (mode === "native") {
      onSaveMouseBindings(without);
    } else if (mode === "holdDpi") {
      onSaveMouseBindings([
        ...without,
        {
          cid: ctrl.cid,
          name: ctrl.name.trim().slice(0, 40) || formatCid(ctrl.cid),
          mode: "holdDpi",
          holdDpi: parsedHoldDpi,
        },
      ]);
    } else {
      onSaveMouseBindings([
        ...without,
        {
          cid: ctrl.cid,
          name: ctrl.name.trim().slice(0, 40) || formatCid(ctrl.cid),
          mode: "steps",
          steps: draftSteps,
        },
      ]);
    }
    setEditingCid(null);
  }

  const activeCtrl =
    activeMouseCid != null
      ? visibleControls.find((c) => c.cid === activeMouseCid)
      : null;

  const divertableControls = visibleControls.filter(
    (c) => c.divertable && !c.isPrimaryClick,
  );

  return (
    <section
      className="msSurface msUnifiedCard"
      aria-label="Unified button bindings"
    >
      <div className="msSectionBar">
        <span className="msMicroLabel">
          <Zap size={12} aria-hidden />
          UNIFIED BUTTON BINDINGS
        </span>
        <div className="msSectionRight">
          {activeMouseCid != null && (
            <span className="msLivePressPill" role="status">
              <i className="msLiveDot" />
              Held · {activeCtrl?.name ?? formatCid(activeMouseCid)}
            </span>
          )}
          <span className="msMicroRight">
            Host Mode · Same engine as Control Pad
          </span>
        </div>
      </div>

      {divertableControls.length > 0 && (
        <MousePinMap
          model={model}
          vendor={vendor}
          connected={connected}
          charging={charging}
          activeDpi={currentDpi}
          controls={divertableControls}
          bindings={mouseBindings}
          onboardProfile={onboardProfile}
          selectedCid={editingCid}
          pressedCid={activeMouseCid ?? null}
          onSelectCid={openEditor}
          pages={pages}
          targets={targets}
        />
      )}

      <div className="msUnifiedList">
        {visibleControls.map((ctrl) => {
          const existing = bindingMap.get(ctrl.cid);
          const summary = summarizeMouseBinding(existing, pages, targets);
          const isEditing = editingCid === ctrl.cid;
          const isPressed = activeMouseCid === ctrl.cid;
          return (
            <div
              key={ctrl.cid}
              className={
                "msUnifiedItem" +
                (isEditing ? " editing" : "") +
                (isPressed ? " livePressed" : "") +
                (summary.bound ? " bound" : "")
              }
            >
              <button
                type="button"
                className="msUnifiedRowBtn"
                aria-expanded={isEditing}
                data-unified-cid={ctrl.cid}
                onClick={() => openEditor(ctrl)}
              >
                <kbd
                  className={
                    "msKeycap msCidChip" + (isPressed ? " livePressed" : "")
                  }
                >
                  {formatCid(ctrl.cid)}
                </kbd>
                <span className="msUnifiedName">{ctrl.name}</span>
                <span
                  className={
                    "msUnifiedSummary" +
                    (summary.bound ? " active" : " native") +
                    (summary.mode === "holdDpi" ? " holdDpi" : "")
                  }
                  title={summary.label}
                >
                  {summary.label}
                </span>
                <Pencil size={12} className="msEditHint" aria-hidden />
              </button>

              {isEditing && (
                <div className="msUnifiedEditor">
                  <div className="msUnifiedModeBar">
                    <div
                      className="msSegmentGroup"
                      role="group"
                      aria-label={`Binding mode for ${ctrl.name}`}
                    >
                      <button
                        type="button"
                        className={
                          "msSegBtn" + (mode === "native" ? " active" : "")
                        }
                        aria-pressed={mode === "native"}
                        onClick={() => setMode("native")}
                      >
                        Native
                      </button>
                      <button
                        type="button"
                        className={
                          "msSegBtn" + (mode === "holdDpi" ? " active" : "")
                        }
                        aria-pressed={mode === "holdDpi"}
                        onClick={() => setMode("holdDpi")}
                      >
                        Hold to DPI (Variable)
                      </button>
                      <button
                        type="button"
                        className={
                          "msSegBtn" + (mode === "steps" ? " active" : "")
                        }
                        aria-pressed={mode === "steps"}
                        onClick={() => setMode("steps")}
                      >
                        Decksmith Actions
                      </button>
                    </div>
                  </div>

                  {mode === "native" && (
                    <p className="msCaption">
                      Unbound — button stays undiverted and runs its standard
                      hardware behavior.
                    </p>
                  )}

                  {mode === "holdDpi" && (
                    <div className="msHoldDpiBox">
                      <div className="msSliderLine">
                        <input
                          aria-label="Hold to DPI slider"
                          className="msRange"
                          type="range"
                          min={holdMin}
                          max={holdSliderMax}
                          step={holdStep}
                          value={holdSliderVal}
                          style={
                            {
                              "--progress": `${holdSliderFraction * 100}%`,
                            } as CSSProperties
                          }
                          onChange={(e) => setHoldDpiText(e.target.value)}
                        />
                        <div className="msHoldDpiField">
                          <input
                            aria-label="Hold to DPI value"
                            className="dpiInput msDpiBox"
                            type="number"
                            min={holdMin}
                            max={holdMax}
                            step={holdStep}
                            value={holdDpiText}
                            onChange={(e) =>
                              setHoldDpiText(
                                e.target.value.replace(/[^\d]/g, "").slice(0, 5),
                              )
                            }
                          />
                          <span className="msUnit">DPI</span>
                        </div>
                      </div>
                      {!holdDpiValid && (
                        <small className="error">
                          Enter a whole DPI between {holdMin} and{" "}
                          {holdMax.toLocaleString()}.
                        </small>
                      )}
                      <p className="msCaption">
                        While held, drops/switches live sensitivity to your
                        chosen DPI and snaps back on release.
                      </p>
                    </div>
                  )}

                  {mode === "steps" && (
                    <div className="msUnifiedSteps">
                      <StepListEditor
                        targets={targets}
                        list={draftSteps}
                        pages={pages}
                        set={setDraftSteps}
                      />
                      {draftSteps.length === 0 && (
                        <p className="msCaption">
                          Add any Decksmith action — Hotkey, Key Light, Switch
                          Control Pad Page, Launch App, Open URL, Media, Volume,
                          or a multi-step macro.
                        </p>
                      )}
                    </div>
                  )}

                  <div className="msUnifiedFooter">
                    <button
                      type="button"
                      className="primary msBtnSave"
                      disabled={!canSave}
                      onClick={() => commitBinding(ctrl)}
                    >
                      <Check size={13} />
                      Save binding
                    </button>
                    <button
                      type="button"
                      className="soft msBtnSave"
                      onClick={() => setEditingCid(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function shortMouseName(name: string) {
  return name.replace(/\s*\((?:Wireless|Wired)\)\s*$/i, "").trim();
}

function formatDuration(minutes: number) {
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h >= 24) {
    const d = Math.floor(h / 24);
    const remH = h % 24;
    return remH > 0 ? `${d}d ${remH}h` : `${d}d`;
  }
  return m >= 10 ? `${h}h ${m}m` : `${h}h`;
}

function BatterySparkline({
  history,
  charging,
}: {
  history?: BatteryHistorySnapshot | null;
  charging: boolean;
}) {
  const points = history?.points ?? [];
  if (points.length < 2) {
    return (
      <div className="msSparkEmpty">
        <span className="msMicroLabel">BATTERY TREND</span>
        <span>
          Recording locally — curve appears after the next change or 15 min
        </span>
      </div>
    );
  }

  const w = 540;
  const h = 52;
  const padX = 7;
  const padY = 6;
  const minT = points[0].at;
  const maxT = Math.max(minT + 1, points[points.length - 1].at);
  const coords = points.map((p) => {
    const x = padX + ((p.at - minT) / (maxT - minT)) * (w - padX * 2);
    const y = h - padY - (p.percent / 100) * (h - padY * 2);
    return { x, y, p };
  });

  const line = coords
    .map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(" ");
  const last = coords[coords.length - 1];
  const area = `${line} L${last.x.toFixed(1)},${(h - padY).toFixed(1)} L${coords[0].x.toFixed(1)},${(h - padY).toFixed(1)} Z`;
  const lowY = h - padY - 0.15 * (h - padY * 2);
  const stroke = charging
    ? "var(--charge)"
    : last.p.percent <= 15
      ? "var(--critical)"
      : "var(--accent)";
  const spanMin = Math.max(1, Math.round((maxT - minT) / 60));

  const gradId = useId();
  return (
    <div className="msSpark">
      <div className="msSparkHead">
        <span className="msMicroLabel">
          BATTERY · LAST {formatDuration(spanMin).toUpperCase()}
        </span>
        <span className="msSparkStat">
          {history?.ratePerHour != null && history?.estimatedMinutes != null
            ? `${history.ratePerHour > 0 ? "+" : ""}${history.ratePerHour}%/hr · ~${formatDuration(history.estimatedMinutes)} ${charging ? "to full" : "left"}`
            : `${points[0].percent}% → ${last.p.percent}%`}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="msSparkSvg"
        preserveAspectRatio="none"
        role="img"
        aria-label={`Battery history from ${points[0].percent}% to ${last.p.percent}%`}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.18" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <line
          x1={padX}
          y1={lowY}
          x2={w - padX}
          y2={lowY}
          stroke="var(--critical)"
          strokeOpacity="0.38"
          strokeDasharray="3 4"
          strokeWidth="1"
        />
        <path d={area} fill={`url(#${gradId})`} />
        <path
          d={line}
          fill="none"
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx={last.x} cy={last.y} r="6" fill={stroke} opacity="0.18" />
        <circle cx={last.x} cy={last.y} r="3" fill={stroke} />
      </svg>
    </div>
  );
}

type MouseFormFactor = "g502" | "mx" | "esports";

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

export function MouseSilhouette({
  activeDpi,
  charging,
  connected,
  vendor,
  model,
  freeSpin,
}: {
  activeDpi: number | null;
  charging: boolean;
  connected: boolean;
  vendor?: string | null;
  model?: string | null;
  freeSpin?: boolean;
}) {
  const uid = useId();
  const bodyId = `${uid}-body`;
  const gripId = `${uid}-grip`;
  const rimId = `${uid}-rim`;
  const wheelId = `${uid}-wheel`;
  const steelId = `${uid}-steel`;
  const dropId = `${uid}-drop`;

  const form = resolveMouseForm(model, vendor);
  const led = !connected
    ? "#4a4d54"
    : charging
      ? "#45d483"
      : vendor === "Razer"
        ? "#44d62c"
        : "#ff5b24";

  const dpiDots =
    !connected || activeDpi == null
      ? 0
      : activeDpi >= 2400
        ? 3
        : activeDpi >= 1200
          ? 2
          : 1;

  const isG502X = /g502\s*x/i.test(model ?? "");

  const badgeText = /mx\s/i.test(model ?? "")
    ? "MX"
    : isG502X
      ? "G502 X"
      : /g502/i.test(model ?? "")
        ? "G502"
        : (vendor || "HID").toUpperCase();

  return (
    <div className={"msHardwareStage" + (connected ? " live" : "")} aria-hidden>
      <div className="msStageGlow" style={{ background: led }} />
      <svg viewBox="0 0 180 264" width="136" height="200" className="msSvg">
        <defs>
          <radialGradient id={bodyId} cx="42%" cy="28%" r="72%">
            <stop stopColor="#4c5059" />
            <stop offset="52%" stopColor="#2f3239" />
            <stop offset="88%" stopColor="#1f2127" />
            <stop offset="100%" stopColor="#141519" />
          </radialGradient>
          <linearGradient id={gripId} x1="0" y1="0" x2="1" y2="0.2">
            <stop stopColor="#14151a" />
            <stop offset="55%" stopColor="#262930" />
            <stop offset="100%" stopColor="#1b1d22" />
          </linearGradient>
          <linearGradient id={rimId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.28" />
            <stop offset="48%" stopColor="#ffffff" stopOpacity="0.07" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.45" />
          </linearGradient>
          <linearGradient id={wheelId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#18191d" />
            <stop offset="48%" stopColor="#6f7480" />
            <stop offset="100%" stopColor="#16171b" />
          </linearGradient>
          <linearGradient id={steelId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#52565f" />
            <stop offset="35%" stopColor="#cfd4de" />
            <stop offset="65%" stopColor="#aeb4c0" />
            <stop offset="100%" stopColor="#464a53" />
          </linearGradient>
          <filter id={dropId} x="-22%" y="-12%" width="144%" height="134%">
            <feDropShadow
              dx="0"
              dy="12"
              stdDeviation="9"
              floodColor="#000000"
              floodOpacity="0.45"
            />
          </filter>
        </defs>

        {form === "mx" && (
          <>
            {/* Sculpted MX Master 3S graphite body with ergonomic thumb saddle */}
            <path
              d="M90 18 C132 18 148 44 150 104 C152 174 140 236 92 244 C64 247 45 233 32 208 C22 190 13 174 17 152 C21 134 29 118 32 94 C35 58 46 18 90 18 Z"
              fill={`url(#${bodyId})`}
              stroke={`url(#${rimId})`}
              strokeWidth="1.5"
              filter={`url(#${dropId})`}
            />
            {/* Sculpted matte thumb rest with subtle diagonal grip ribs */}
            <path
              d="M34 110 C45 122 46 150 40 176 C35 194 42 214 55 227 L32 208 C21 190 14 174 18 152 C22 135 28 124 34 110 Z"
              fill={`url(#${gripId})`}
              stroke="#0e0f13"
              strokeWidth="1"
            />
            <g stroke="#ffffff" strokeOpacity="0.06" strokeWidth="1">
              <line x1="22" y1="154" x2="36" y2="148" />
              <line x1="20" y1="164" x2="37" y2="157" />
              <line x1="21" y1="174" x2="37" y2="167" />
              <line x1="24" y1="184" x2="38" y2="177" />
            </g>
            {/* Clean LMB / RMB split */}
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
              strokeWidth="1.4"
            />
            {/* Iconic machined stainless-steel MagSpeed scroll wheel */}
            <rect
              x="79"
              y="32"
              width="22"
              height="46"
              rx="10"
              fill="#0f1014"
              stroke="#ffffff14"
              strokeWidth="1"
            />
            <rect
              x="83"
              y="36"
              width="14"
              height="38"
              rx="6"
              fill={`url(#${steelId})`}
            />
            {!freeSpin && (
              <g stroke="#2a2d34" strokeWidth="1" opacity="0.55">
                <line x1="85" y1="43" x2="95" y2="43" />
                <line x1="85" y1="49" x2="95" y2="49" />
                <line x1="85" y1="55" x2="95" y2="55" />
                <line x1="85" y1="61" x2="95" y2="61" />
                <line x1="85" y1="67" x2="95" y2="67" />
              </g>
            )}
            {/* SmartShift mode toggle button */}
            <rect
              x="86"
              y="84"
              width="8"
              height="14"
              rx="4"
              fill="#22242b"
              stroke="#ffffff1f"
              strokeWidth="0.9"
            />
            {/* Iconic horizontal stainless-steel thumb wheel + side buttons */}
            <rect
              x="27"
              y="92"
              width="9"
              height="26"
              rx="3"
              fill={`url(#${steelId})`}
              stroke="#121317"
              strokeWidth="1"
            />
            <g stroke="#2a2d34" strokeWidth="0.9" opacity="0.6">
              <line x1="29" y1="98" x2="34" y2="98" />
              <line x1="29" y1="103" x2="34" y2="103" />
              <line x1="29" y1="108" x2="34" y2="108" />
              <line x1="29" y1="113" x2="34" y2="113" />
            </g>
            <rect
              x="31"
              y="123"
              width="6.5"
              height="14"
              rx="2.5"
              fill="#22242b"
              stroke="#ffffff1c"
              strokeWidth="0.9"
            />
            <rect
              x="30"
              y="139"
              width="6.5"
              height="14"
              rx="2.5"
              fill="#22242b"
              stroke="#ffffff1c"
              strokeWidth="0.9"
            />
            {/* Single discreet hardware status LED */}
            <circle
              cx="90"
              cy="112"
              r="2.1"
              fill={led}
              opacity={connected ? 0.95 : 0.35}
            />
          </>
        )}

        {form === "g502" && (
          <>
            {/* Angular sculpted G502 X PLUS silhouette with crisp thumb wing */}
            <path
              d="M90 16 L122 20 C142 26 151 54 152 104 C153 166 146 226 112 242 C96 249 74 246 58 232 L26 206 C15 196 14 182 21 162 L27 136 C30 118 28 96 31 64 C35 30 56 16 90 16 Z"
              fill={`url(#${bodyId})`}
              stroke={`url(#${rimId})`}
              strokeWidth="1.5"
              filter={`url(#${dropId})`}
            />
            {/* Angular rubberized thumb wing */}
            <path
              d="M35 88 L46 106 L41 166 L54 222 L26 204 C17 195 16 182 22 162 L28 134 Z"
              fill={`url(#${gripId})`}
              stroke="#0f1014"
              strokeWidth="1"
            />
            {/* Sharp geometric LMB / RMB split + diagonal facet lines */}
            <path
              d="M90 16 L90 98"
              stroke="#0c0d10"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <path
              d="M34 94 L82 108 L90 100 L102 108 L150 92"
              fill="none"
              stroke="#0c0d10"
              strokeWidth="1.5"
            />
            <path
              d="M46 107 L84 126 L134 106"
              fill="none"
              stroke="#ffffff"
              strokeOpacity="0.06"
              strokeWidth="1"
            />
            {/* Index-edge G8 / G7 triggers + front sniper paddle + G5 / G4 thumb buttons */}
            <g fill="#23252c" stroke="#ffffff22" strokeWidth="1">
              <path d="M40 39 L49 37 L48 56 L39 58 Z" />
              <path d="M37 62 L46 60 L45 78 L36 80 Z" />
              <path d="M22 100 L33 98 L32 117 L21 114 Z" />
              <rect x="27" y="123" width="7.5" height="18" rx="2.5" />
              <rect x="28" y="146" width="7.5" height="18" rx="2.5" />
            </g>
            {/* Recessed scroll wheel + mechanical latch + G9 button */}
            <rect
              x="79"
              y="30"
              width="22"
              height="46"
              rx="9"
              fill="#0e0f13"
              stroke="#ffffff14"
              strokeWidth="1"
            />
            <rect
              x="83"
              y="34"
              width="14"
              height="38"
              rx="5.5"
              fill={`url(#${wheelId})`}
            />
            {!freeSpin && (
              <g stroke="#0e0f12" strokeWidth="1.2" opacity="0.65">
                <line x1="85" y1="41" x2="95" y2="41" />
                <line x1="85" y1="47" x2="95" y2="47" />
                <line x1="85" y1="53" x2="95" y2="53" />
                <line x1="85" y1="59" x2="95" y2="59" />
                <line x1="85" y1="65" x2="95" y2="65" />
              </g>
            )}
            <rect
              x="86.5"
              y="80"
              width="7"
              height="7.5"
              rx="2"
              fill="#191b21"
              stroke="#ffffff18"
              strokeWidth="0.8"
            />
            <rect
              x="86"
              y="91"
              width="8"
              height="12"
              rx="3"
              fill="#22242b"
              stroke="#ffffff20"
              strokeWidth="0.9"
            />
            {/* Iconic G502 X PLUS angular LIGHTSYNC 8-LED Y-chevron strip */}
            <path
              d="M58 117 L90 128 L122 117"
              fill="none"
              stroke={led}
              strokeOpacity={connected ? 0.9 : 0.24}
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <line
              x1="90"
              y1="128"
              x2="90"
              y2="138"
              stroke={led}
              strokeOpacity={connected ? 0.72 : 0.18}
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            {isG502X ? (
              <circle
                cx="90"
                cy="112"
                r="1.8"
                fill={led}
                opacity={connected ? 0.95 : 0.3}
              />
            ) : (
              <>
                <rect
                  x="44"
                  y="132"
                  width="7"
                  height="2.2"
                  rx="1"
                  fill={dpiDots >= 3 ? led : "#363943"}
                />
                <rect
                  x="44"
                  y="138"
                  width="7"
                  height="2.2"
                  rx="1"
                  fill={dpiDots >= 2 ? led : "#363943"}
                />
                <rect
                  x="44"
                  y="144"
                  width="7"
                  height="2.2"
                  rx="1"
                  fill={dpiDots >= 1 ? led : "#363943"}
                />
              </>
            )}
          </>
        )}

        {form === "esports" && (
          <>
            {/* Ultralight symmetrical esports silhouette (Viper V3 Pro / Superlight) */}
            <path
              d="M90 18 C128 18 144 40 142 94 C140 124 146 154 141 194 C135 230 116 246 90 246 C64 246 45 230 39 194 C34 154 40 124 38 94 C36 40 52 18 90 18 Z"
              fill={`url(#${bodyId})`}
              stroke={`url(#${rimId})`}
              strokeWidth="1.5"
              filter={`url(#${dropId})`}
            />
            {/* Subtle trigger comfort-groove highlights */}
            <path
              d="M54 32 C62 28 74 27 77 32 L76 88 C66 90 54 88 50 82 Z"
              fill="#ffffff"
              fillOpacity="0.03"
            />
            <path
              d="M126 32 C118 28 106 27 103 32 L104 88 C114 90 126 88 130 82 Z"
              fill="#ffffff"
              fillOpacity="0.03"
            />
            {/* Minimal clean LMB / RMB split */}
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
            {/* Flush side buttons on left waist */}
            <rect
              x="34"
              y="102"
              width="5.5"
              height="21"
              rx="2.5"
              fill="#22242b"
              stroke="#ffffff20"
              strokeWidth="0.9"
            />
            <rect
              x="34"
              y="127"
              width="5.5"
              height="19"
              rx="2.5"
              fill="#22242b"
              stroke="#ffffff20"
              strokeWidth="0.9"
            />
            {/* Tactile rubberized esports scroll wheel */}
            <rect
              x="80"
              y="32"
              width="20"
              height="44"
              rx="9"
              fill="#0e0f13"
              stroke="#ffffff14"
              strokeWidth="1"
            />
            <rect
              x="83.5"
              y="36"
              width="13"
              height="36"
              rx="5.5"
              fill={`url(#${wheelId})`}
            />
            <g stroke="#0d0e11" strokeWidth="1.2" opacity="0.65">
              <line x1="85.5" y1="43" x2="94.5" y2="43" />
              <line x1="85.5" y1="49" x2="94.5" y2="49" />
              <line x1="85.5" y1="55" x2="94.5" y2="55" />
              <line x1="85.5" y1="61" x2="94.5" y2="61" />
              <line x1="85.5" y1="67" x2="94.5" y2="67" />
            </g>
            {/* Status LED */}
            <circle
              cx="90"
              cy="86"
              r="2.2"
              fill={led}
              opacity={connected ? 0.95 : 0.3}
            />
          </>
        )}

        {/* Restrained studio heel mark */}
        <text
          x="90"
          y="218"
          textAnchor="middle"
          fill="#ffffff"
          fillOpacity="0.28"
          fontSize="8"
          fontFamily="Consolas, monospace"
          letterSpacing="2.4"
        >
          {badgeText}
        </text>
      </svg>
    </div>
  );
}

function OnboardProfilePanel({
  profile,
  min,
  max,
  step,
  supportedRates,
  pending,
  onSave,
}: {
  profile: MouseProfileInfo;
  min: number;
  max: number;
  step: number;
  supportedRates: number[];
  pending?: boolean;
  onSave: (payload: string) => void;
}) {
  const [stages, setStages] = useState<number[]>(profile.dpiStages);
  const [defaultIndex, setDefaultIndex] = useState(profile.defaultDpiIndex);
  const [shiftIndex, setShiftIndex] = useState(profile.shiftDpiIndex);
  const [rate, setRate] = useState(profile.reportRateHz ?? 1000);

  useEffect(() => {
    setStages(profile.dpiStages);
    setDefaultIndex(profile.defaultDpiIndex);
    setShiftIndex(profile.shiftDpiIndex);
    setRate(profile.reportRateHz ?? 1000);
  }, [
    profile.index,
    profile.dpiStages.join(","),
    profile.defaultDpiIndex,
    profile.shiftDpiIndex,
    profile.reportRateHz,
  ]);

  const valid =
    stages.length >= 1 &&
    stages.length <= 5 &&
    stages.every(
      (v) =>
        Number.isInteger(v) && v >= min && v <= max && (v - min) % step === 0,
    );

  return (
    <section className="msAsideBlock">
      <div className="msAsideHead">
        <h3>Profile {profile.index} memory</h3>
        <span className="msMicroLabel">ONBOARD FLASH</span>
      </div>
      <div className="msStageInputs">
        {stages.map((val, i) => (
          <label key={i} className="msStageField">
            <span>{i + 1}</span>
            <input
              aria-label={`Profile stage ${i + 1} DPI`}
              type="number"
              min={min}
              max={max}
              step={step}
              value={val}
              onChange={(e) => {
                const next = stages.slice();
                next[i] = Number(e.target.value);
                setStages(next);
              }}
            />
          </label>
        ))}
      </div>
      <div className="msTwoCol">
        <label className="msSelectField">
          <span>Default</span>
          <select
            aria-label="Default onboard DPI stage"
            value={defaultIndex}
            onChange={(e) => setDefaultIndex(Number(e.target.value))}
          >
            {stages.map((v, i) => (
              <option key={i} value={i}>
                #{i + 1} · {v}
              </option>
            ))}
          </select>
        </label>
        <label className="msSelectField">
          <span>DPI-Shift</span>
          <select
            aria-label="Onboard DPI-Shift stage"
            value={shiftIndex}
            onChange={(e) => setShiftIndex(Number(e.target.value))}
          >
            {stages.map((v, i) => (
              <option key={i} value={i}>
                #{i + 1} · {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      {supportedRates.length > 0 && (
        <label className="msSelectField">
          <span>Polling rate</span>
          <select
            aria-label="Onboard polling rate"
            value={rate}
            onChange={(e) => setRate(Number(e.target.value))}
          >
            {supportedRates.map((hz) => (
              <option key={hz} value={hz}>
                {hz} Hz ({1000 / hz} ms)
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        className="primary fullBtn"
        disabled={pending || !valid}
        onClick={() =>
          onSave(
            JSON.stringify({
              profile: profile.index,
              dpiStages: stages,
              defaultIndex,
              shiftIndex,
              reportRateHz: rate,
            }),
          )
        }
      >
        <Save size={15} />
        {pending ? "Writing memory…" : "Save to mouse memory"}
      </button>
      <p className="msCaption">
        Backs up the original sector locally and confirms CRC-16 readback.
        Buttons and lighting stay intact.
      </p>
    </section>
  );
}

const RGB_SWATCHES = [
  { hex: "#ff5422", name: "Decksmith Orange" },
  { hex: "#fafaf9", name: "Pure White" },
  { hex: "#38bdf8", name: "Ice Blue" },
  { hex: "#a855f7", name: "Violet" },
  { hex: "#22c55e", name: "Emerald" },
  { hex: "#facc15", name: "Amber" },
  { hex: "#fb7185", name: "Coral" },
  { hex: "#6366f1", name: "Indigo" },
] as const;

const RGB_EFFECTS = [
  { value: "Off", label: "Off" },
  { value: "Fixed", label: "Static" },
  { value: "Breathing", label: "Breathing" },
  { value: "Cycle", label: "Cycle" },
] as const;

const RGB_SPEEDS = [
  { ms: 8000, label: "Slow" },
  { ms: 4000, label: "Medium" },
  { ms: 1500, label: "Fast" },
] as const;

type RgbEffect = (typeof RGB_EFFECTS)[number]["value"];

function normalizeRgbEffect(effect: string): RgbEffect {
  const lower = (effect || "").toLowerCase();
  if (lower === "off") return "Off";
  if (lower === "breathing" || lower === "breathe") return "Breathing";
  if (lower === "cycle" || lower === "colorcycle") return "Cycle";
  return "Fixed";
}

function normalizeRgbHex(color: string): string {
  const trimmed = (color || "").trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
  if (/^[0-9a-f]{6}$/.test(trimmed)) return `#${trimmed}`;
  return "#ff5422";
}

function clampRgbBrightness(value: number): number {
  if (!Number.isFinite(value)) return 80;
  return Math.max(10, Math.min(100, Math.round(value)));
}

function nearestSpeedMs(speedMs: number): 8000 | 4000 | 1500 {
  if (speedMs >= 6000) return 8000;
  if (speedMs <= 2500) return 1500;
  return 4000;
}

function LightsyncRgbCard({
  rgb,
  pending,
  onApply,
}: {
  rgb: MouseRgbInfo;
  pending?: boolean;
  onApply: (payload: string) => void;
}) {
  const serverEffect = normalizeRgbEffect(rgb.effect);
  const serverColor = normalizeRgbHex(rgb.color);
  const serverBrightness = clampRgbBrightness(rgb.brightness);
  const serverSpeed = rgb.speedMs > 0 ? rgb.speedMs : 4000;

  const [effect, setEffect] = useState<RgbEffect>(serverEffect);
  const [color, setColor] = useState<string>(serverColor);
  const [brightness, setBrightness] = useState<number>(serverBrightness);
  const [speedMs, setSpeedMs] = useState<number>(serverSpeed);

  useEffect(() => {
    setEffect(serverEffect);
    setColor(serverColor);
    setBrightness(serverBrightness);
    setSpeedMs(serverSpeed);
  }, [serverEffect, serverColor, serverBrightness, serverSpeed]);

  const showColor = effect === "Fixed" || effect === "Breathing";
  const showSpeed = effect === "Breathing" || effect === "Cycle";
  const isDirty =
    effect !== serverEffect ||
    (effect !== "Off" && brightness !== serverBrightness) ||
    (showColor && color !== serverColor) ||
    (showSpeed && speedMs !== serverSpeed);

  const selectedSpeedPreset = nearestSpeedMs(speedMs);

  return (
    <section className="msSurface" aria-label="LIGHTSYNC RGB lighting">
      <div className="msSectionBar">
        <span className="msMicroLabel">
          <Sparkles size={12} aria-hidden />
          LIGHTSYNC RGB
        </span>
        <span className="msMicroRight">
          {rgb.effect === "Off"
            ? "Off · Max battery life"
            : `${rgb.zoneCount} LED ${rgb.zoneCount === 1 ? "zone" : "zones"}`}
        </span>
      </div>

      <div className="msRgbGrid">
        <div className="msRgbRow">
          <span className="msRgbLabel">Effect</span>
          <div className="msSegmentGroup" role="group" aria-label="RGB effect">
            {RGB_EFFECTS.map((opt) => {
              const isActive = effect === opt.value;
              const disableOff =
                opt.value === "Off" && isActive && serverEffect === "Off";
              return (
                <button
                  key={opt.value}
                  type="button"
                  className={"msSegBtn" + (isActive ? " active" : "")}
                  disabled={pending || disableOff}
                  onClick={() => {
                    setEffect(opt.value);
                    if (opt.value === "Off") {
                      onApply(
                        JSON.stringify({
                          effect: "Off",
                          color,
                          brightness,
                          speedMs,
                        }),
                      );
                    }
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {showColor && (
          <div className="msRgbRow">
            <span className="msRgbLabel">Color</span>
            <div className="msRgbSwatches">
              {RGB_SWATCHES.map((swatch) => {
                const selected = color.toLowerCase() === swatch.hex;
                return (
                  <button
                    key={swatch.hex}
                    type="button"
                    className={"msRgbSwatch" + (selected ? " active" : "")}
                    style={{ background: swatch.hex }}
                    aria-label={swatch.name}
                    aria-pressed={selected}
                    title={`${swatch.name} (${swatch.hex.toUpperCase()})`}
                    disabled={pending}
                    onClick={() => setColor(swatch.hex)}
                  />
                );
              })}
              <input
                type="color"
                aria-label="Custom RGB color"
                className="msRgbColorPick"
                value={color}
                disabled={pending}
                title="Custom RGB color"
                onChange={(e) => setColor(e.target.value.toLowerCase())}
              />
              <span className="msRgbHex">{color.toUpperCase()}</span>
            </div>
          </div>
        )}

        {effect !== "Off" && (
          <>
            <div className="msRgbRow msRgbSliderRow">
              <span className="msRgbLabel">Brightness</span>
              <div className="msRgbSliderWrap">
                <input
                  aria-label="RGB brightness"
                  className="msRange"
                  type="range"
                  min={10}
                  max={100}
                  step={1}
                  value={brightness}
                  disabled={pending}
                  style={
                    {
                      "--progress": `${((brightness - 10) / 90) * 100}%`,
                    } as CSSProperties
                  }
                  onChange={(e) => setBrightness(Number(e.target.value))}
                />
                <output className="msRgbValue">{brightness}%</output>
              </div>
            </div>

            <div className="msRgbRow msRgbFooter">
              {showSpeed ? (
                <div className="msRgbSpeedWrap">
                  <span className="msRgbLabel">Speed</span>
                  <div
                    className="msSegmentGroup"
                    role="group"
                    aria-label="RGB effect speed"
                  >
                    {RGB_SPEEDS.map((s) => (
                      <button
                        key={s.ms}
                        type="button"
                        className={
                          "msSegBtn" +
                          (selectedSpeedPreset === s.ms ? " active" : "")
                        }
                        disabled={pending}
                        onClick={() => setSpeedMs(s.ms)}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <span className="msRgbPreviewMeta">
                  <i className="msRgbDot" style={{ background: color }} />
                  Static · {brightness}% brightness
                </span>
              )}
              <button
                type="button"
                className={(isDirty ? "primary" : "soft") + " msRgbApplyBtn"}
                disabled={pending}
                onClick={() =>
                  onApply(
                    JSON.stringify({
                      effect,
                      color,
                      brightness,
                      speedMs,
                    }),
                  )
                }
              >
                {pending ? "Applying…" : "Apply lighting"}
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

export function MouseWorkspace({
  state,
  pages,
  targets,
  mouseBindings,
  onSaveMouseBindings,
  activeMouseCid,
  openControllers,
}: {
  state: ReturnType<typeof useAccessories>;
  config?: Config;
  pages: Page[];
  targets: TargetMap;
  mouseBindings: MouseBinding[];
  onSaveMouseBindings: (next: MouseBinding[]) => void;
  activeMouseCid?: number | null;
  openControllers: () => void;
}) {
  const {
    data: { mouse, batteryHistory, bluetooth },
    desk,
    activeMouseId,
    feedback,
    request,
  } = state;
  const [dpi, setDpi] = useState(String(mouse?.dpi ?? 1600));
  const [layer, setLayer] = useState<"normal" | "shift">("normal");
  const [editingButton, setEditingButton] = useState<number | null>(null);
  const [selectedAction, setSelectedAction] = useState<string>("DPI Shift");

  useEffect(() => {
    if (mouse?.dpi != null) setDpi(String(mouse.dpi));
  }, [mouse?.dpi]);

  const inputs = deskInputs(
    desk?.keyboards ?? [],
    bluetooth ?? desk?.bluetooth ?? [],
  );
  const details = mouse?.details ?? null;
  const activeProfile = details?.profiles?.find((p) => p.active) ?? null;

  useEffect(() => {
    setEditingButton(null);
  }, [activeProfile?.index, layer, activeMouseId]);
  const dpiMin = details?.dpiMin ?? 100;
  const dpiMax = details?.dpiMax ?? 25600;
  const dpiStep = details?.dpiStep ?? 50;
  const sliderMax = Math.min(dpiMax, 6400);
  const parsedDpi = Number(dpi);
  const sliderValue = Math.min(
    sliderMax,
    Math.max(dpiMin, parsedDpi || dpiMin),
  );
  const sliderFraction =
    (sliderValue - dpiMin) / Math.max(1, sliderMax - dpiMin);
  const dpiValid =
    Number.isInteger(parsedDpi) &&
    (details?.dpiList
      ? details.dpiList.includes(parsedDpi)
      : parsedDpi >= dpiMin &&
        parsedDpi <= dpiMax &&
        (parsedDpi - dpiMin) % dpiStep === 0);

  const batteryTone = mouse?.charging
    ? "good"
    : mouse?.battery != null && mouse.battery <= 15
      ? "critical"
      : mouse?.battery != null && mouse.battery <= 35
        ? "warn"
        : "good";

  const canRemapButtons = Boolean(details?.canEditOnboard && activeProfile);

  const parsedNormalButtons: ParsedButtonRow[] = activeProfile
    ? activeProfile.buttons.map((entry) =>
        parseButtonEntry(entry, mouse?.name),
      )
    : [];

  const buttonRows: ParsedButtonRow[] = (() => {
    if (!activeProfile) {
      return (details?.extraControls ?? []).map((entry) =>
        parseButtonEntry(entry, mouse?.name),
      );
    }
    if (layer === "normal") return parsedNormalButtons;
    if (!canRemapButtons) {
      return activeProfile.shiftButtons.map((entry) =>
        parseButtonEntry(entry, mouse?.name),
      );
    }
    const shiftMap = new Map<number, string>();
    for (const entry of activeProfile.shiftButtons) {
      const parsed = parseButtonEntry(entry, mouse?.name);
      if (parsed.btnIndex != null) shiftMap.set(parsed.btnIndex, parsed.action);
    }
    const total = Math.max(
      parsedNormalButtons.length,
      details?.buttonCount ?? 0,
    );
    return Array.from({ length: total }, (_, idx) => {
      const btnIndex = idx + 1;
      const override = shiftMap.get(btnIndex);
      return {
        key: `shift-B${btnIndex}`,
        keycap: `B${btnIndex}`,
        btnIndex,
        physicalName: physicalButtonLabel(btnIndex, mouse?.name),
        action: override ?? "(same as normal)",
        inherited: override == null,
      };
    });
  })();

  const dpiShiftRow = parsedNormalButtons.find((b) =>
    /^dpi[\s-]?shift$/i.test(b.action.trim()),
  );
  const shiftDpi =
    activeProfile?.dpiStages[activeProfile.shiftDpiIndex] ?? null;

  function openButtonEditor(row: ParsedButtonRow) {
    if (!canRemapButtons || row.btnIndex == null) return;
    if (editingButton === row.btnIndex) {
      setEditingButton(null);
      return;
    }
    setEditingButton(row.btnIndex);
    setSelectedAction(
      row.inherited ? "Play / Pause" : canonicalAction(row.action),
    );
  }

  function saveButtonMapping(btnIndex: number, action: string) {
    if (!activeProfile) return;
    request(
      "mouse",
      "saveProfile",
      JSON.stringify({
        profile: activeProfile.index,
        dpiStages: activeProfile.dpiStages,
        defaultIndex: activeProfile.defaultDpiIndex,
        shiftIndex: activeProfile.shiftDpiIndex,
        reportRateHz: activeProfile.reportRateHz ?? 1000,
        buttons: [{ index: btnIndex, layer, action }],
      }),
    );
    setEditingButton(null);
  }

  function saveShiftStage(nextShiftIndex: number) {
    if (!activeProfile) return;
    request(
      "mouse",
      "saveProfile",
      JSON.stringify({
        profile: activeProfile.index,
        dpiStages: activeProfile.dpiStages,
        defaultIndex: activeProfile.defaultDpiIndex,
        shiftIndex: nextShiftIndex,
        reportRateHz: activeProfile.reportRateHz ?? 1000,
      }),
    );
  }

  return (
    <main className="deviceWorkspace">
      <div className="workspace wsCanvasWrap">
        <nav className="row msNav">
          <div className="msTitleGroup">
            <h1>{mouse?.name ? shortMouseName(mouse.name) : "Mouse"}</h1>
            {details && <span className="msSubPill">{details.transport}</span>}
          </div>
          <div className="spacer" />
          {mouse ? (
            <div className="row" style={{ gap: 6 }}>
              <button
                className="soft"
                disabled={feedback.mouse.pending}
                onClick={() => request("mouse", "connect", activeMouseId ?? "")}
              >
                <RefreshCw size={14} />
                Refresh
              </button>
              <button
                disabled={feedback.mouse.pending}
                onClick={() => request("mouse", "disconnect")}
              >
                Disconnect
              </button>
            </div>
          ) : (
            <button
              className="primary connectMouseWs"
              disabled={feedback.mouse.pending}
              onClick={() => request("mouse", "connect")}
            >
              <Plug size={15} />
              {feedback.mouse.pending ? "Connecting…" : "Connect mouse"}
            </button>
          )}
        </nav>

        <div className="wsScroll">
          {/* Compact multi-mouse switcher strip (only when 2+ supported mice detected) */}
          {desk && desk.mice.length > 1 && (
            <div
              className="msMultiBar"
              role="region"
              aria-label="Detected mice"
            >
              <span className="msMicroLabel">
                {desk.mice.length} mice detected
              </span>
              <div className="msSegmentGroup">
                {desk.mice.map((item) => {
                  const isCurrent =
                    activeMouseId === item.id ||
                    (!activeMouseId && mouse?.name === item.name);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-mouse-pick={item.id}
                      aria-pressed={isCurrent}
                      className={"msSegBtn" + (isCurrent ? " active" : "")}
                      disabled={feedback.mouse.pending || isCurrent}
                      onClick={() => request("mouse", "connect", item.id)}
                    >
                      {shortMouseName(item.name)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {feedback.mouse.error && (
            <div role="alert" className="wsAlert">
              {feedback.mouse.error}
            </div>
          )}

          {!mouse ? (
            <div className="msEmptyStage">
              <MouseSilhouette
                activeDpi={null}
                charging={false}
                connected={false}
                vendor={desk?.mice[0]?.vendor}
                model={desk?.mice[0]?.name}
              />
              <div className="msEmptyCopy">
                <span className="msMicroLabel">DIRECT HID CONTROL</span>
                <h2>Connect a mouse</h2>
                <p>
                  Connect a Logitech or Razer mouse to check battery history and
                  adjust sensitivity, polling or onboard profiles where
                  supported.
                </p>
                <div className="row wrapRow" style={{ gap: 10, marginTop: 4 }}>
                  <button
                    className="primary"
                    disabled={feedback.mouse.pending}
                    onClick={() => request("mouse", "connect")}
                  >
                    <Mouse size={15} />
                    {feedback.mouse.pending
                      ? "Scanning for mice…"
                      : "Scan & connect mouse"}
                  </button>
                  <button className="soft" onClick={openControllers}>
                    <Grid2X2 size={15} />
                    Bind any mouse’s buttons
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="msLayout">
              {/* Unified Hardware Centerpiece Surface */}
              <section className="msSurface msHeroSurface">
                <MouseSilhouette
                  activeDpi={mouse.dpi}
                  charging={!!mouse.charging}
                  connected
                  vendor={details?.vendor}
                  model={mouse.name}
                  freeSpin={details?.wheel?.smartShiftMode === "Free-spin"}
                />

                <div className="msHeroContent">
                  <div className="msMetricsStrip">
                    <div className={"msMetric " + batteryTone}>
                      <span className="msMicroLabel">
                        {mouse.charging ? (
                          <BatteryCharging size={12} />
                        ) : batteryTone === "critical" ? (
                          <BatteryWarning size={12} />
                        ) : (
                          <Battery size={12} />
                        )}
                        BATTERY
                      </span>
                      <div className="msMetricValue">
                        {mouse.battery == null ? "—" : `${mouse.battery}%`}
                      </div>
                      <div className="msMetricSub">
                        {mouse.charging
                          ? "Charging"
                          : details?.batteryLevel || "Discharging"}
                      </div>
                      {mouse.battery != null && (
                        <div className="msHairBar">
                          <i
                            style={{
                              width: `${Math.max(3, mouse.battery)}%`,
                            }}
                          />
                        </div>
                      )}
                    </div>

                    <div className="msMetric">
                      <span className="msMicroLabel">SENSITIVITY</span>
                      <div className="msMetricValue">
                        {mouse.dpi == null ? "—" : mouse.dpi.toLocaleString()}
                        {mouse.dpi != null && (
                          <span className="msUnit">DPI</span>
                        )}
                      </div>
                      <div className="msMetricSub">
                        {details?.dpiMin != null && details?.dpiMax != null
                          ? `${details.dpiMin}–${details.dpiMax.toLocaleString()} range`
                          : "Live sensor"}
                      </div>
                    </div>

                    <div className="msMetric">
                      <span className="msMicroLabel">POLLING</span>
                      <div className="msMetricValue">
                        {details?.reportRateHz ? details.reportRateHz : "—"}
                        {details?.reportRateHz && (
                          <span className="msUnit">Hz</span>
                        )}
                      </div>
                      <div className="msMetricSub">
                        {details?.mode || "Connected"}
                      </div>
                    </div>
                  </div>

                  {mouse.battery != null && (
                    <BatterySparkline
                      history={batteryHistory}
                      charging={!!mouse.charging}
                    />
                  )}
                </div>
              </section>

              {/* G HUB Host Mode Helper Banner */}
              {details?.mode === "Host software" && (
                <div
                  className="msModeBanner"
                  role="region"
                  aria-label="G HUB Host Mode active"
                >
                  <div className="msModeBannerInfo">
                    <span className="msModeBannerIcon" aria-hidden>
                      <Cpu size={16} />
                    </span>
                    <div className="msModeBannerCopy">
                      <strong>Host Mode active</strong>
                      <small>
                        Unified Button Bindings below run live in Host Mode.
                        Switch to Onboard Memory only if you want profiles stored
                        directly in mouse flash.
                      </small>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="primary msModeBannerBtn"
                    disabled={feedback.mouse.pending}
                    onClick={() => request("mouse", "onboardMode", "true")}
                  >
                    Switch to Onboard Memory
                  </button>
                </div>
              )}

              {/* Precision Sensitivity & Polling Console */}
              <section className="msSurface">
                <div className="msSectionBar">
                  <span className="msMicroLabel">LIVE SENSITIVITY</span>
                  {details?.dpiStep != null && (
                    <span className="msMicroRight">
                      Step {details.dpiStep} DPI
                    </span>
                  )}
                </div>

                {activeProfile && activeProfile.dpiStages.length > 0 && (
                  <div className="msDetentRail">
                    {activeProfile.dpiStages.map((stage, idx) => {
                      const isCurrent = mouse.dpi === stage;
                      const tag =
                        idx === activeProfile.defaultDpiIndex
                          ? "Default"
                          : idx === activeProfile.shiftDpiIndex
                            ? "Shift"
                            : `Stage ${idx + 1}`;
                      return (
                        <button
                          key={idx}
                          type="button"
                          className={"msDetent" + (isCurrent ? " active" : "")}
                          disabled={feedback.mouse.pending}
                          onClick={() =>
                            request("mouse", "apply", String(stage))
                          }
                        >
                          <i className="msLedDot" />
                          <span className="msDetentTag">{tag}</span>
                          <strong>{stage}</strong>
                        </button>
                      );
                    })}
                  </div>
                )}

                {mouse.canSetDpi ? (
                  details?.dpiList ? (
                    <div className="row" style={{ gap: 10 }}>
                      <select
                        aria-label="Mouse sensitivity"
                        value={dpi}
                        onChange={(e) => setDpi(e.target.value)}
                      >
                        {details.dpiList.map((n) => (
                          <option key={n} value={n}>
                            {n} DPI
                          </option>
                        ))}
                      </select>
                      <button
                        className="soft"
                        disabled={feedback.mouse.pending || !dpiValid}
                        onClick={() => request("mouse", "apply", dpi)}
                      >
                        Apply DPI
                      </button>
                    </div>
                  ) : (
                    <div className="msSliderLine">
                      <input
                        aria-label="Live DPI slider"
                        className="msRange"
                        type="range"
                        min={dpiMin}
                        max={sliderMax}
                        step={dpiStep}
                        value={sliderValue}
                        style={
                          {
                            "--progress": `${sliderFraction * 100}%`,
                          } as CSSProperties
                        }
                        onChange={(e) => setDpi(e.target.value)}
                      />
                      <input
                        aria-label="Live custom DPI"
                        className="dpiInput msDpiBox"
                        type="number"
                        min={dpiMin}
                        max={dpiMax}
                        step={dpiStep}
                        value={dpi}
                        onChange={(e) => setDpi(e.target.value)}
                      />
                      <button
                        className="soft"
                        disabled={feedback.mouse.pending || !dpiValid}
                        onClick={() => request("mouse", "apply", dpi)}
                      >
                        {feedback.mouse.pending ? "Applying…" : "Apply"}
                      </button>
                    </div>
                  )
                ) : (
                  <p className="msCaption">
                    This mouse did not advertise adjustable DPI.
                  </p>
                )}

                {details?.canSetPollingRate &&
                  details.supportedReportRates.length > 1 && (
                    <div className="msInlineBand">
                      <span className="msMicroLabel">POLLING RATE</span>
                      <div className="msSegmentGroup">
                        {details.supportedReportRates.map((hz) => (
                          <button
                            key={hz}
                            type="button"
                            className={
                              "msSegBtn" +
                              (details.reportRateHz === hz ? " active" : "")
                            }
                            disabled={
                              feedback.mouse.pending ||
                              details.reportRateHz === hz
                            }
                            onClick={() =>
                              request("mouse", "polling", String(hz))
                            }
                          >
                            {hz} Hz
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
              </section>

              {/* Wheel & Multi-Host Controls (Options+ / MX / Hi-Res scroll) */}
              {(details?.wheel || details?.easySwitch) && (
                <section className="msSurface">
                  <div className="msSectionBar">
                    <span className="msMicroLabel">WHEEL &amp; MULTI-HOST</span>
                    <span className="msMicroRight">Live hardware controls</span>
                  </div>
                  <div className="msControlRows">
                    {details.wheel?.hasSmartShift && (
                      <div className="msControlRow">
                        <div>
                          <strong>SmartShift scroll</strong>
                          <small>
                            {details.wheel.smartShiftThreshold === 255
                              ? "Manual mode"
                              : `Auto-disengage at sensitivity ${details.wheel.smartShiftThreshold}`}
                          </small>
                        </div>
                        <div className="msSegmentGroup">
                          {(["Ratchet", "Free-spin"] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              className={
                                "msSegBtn" +
                                (details.wheel?.smartShiftMode === mode
                                  ? " active"
                                  : "")
                              }
                              disabled={feedback.mouse.pending}
                              onClick={() =>
                                request(
                                  "mouse",
                                  "smartShift",
                                  JSON.stringify({
                                    mode,
                                    threshold:
                                      details.wheel?.smartShiftThreshold ?? 15,
                                    torque: details.wheel?.torque,
                                  }),
                                )
                              }
                            >
                              {mode}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {details.wheel?.hasInvertScroll && (
                      <div className="msControlRow">
                        <div>
                          <strong>Scroll direction</strong>
                          <small>Hardware wheel polarity</small>
                        </div>
                        <div className="msSegmentGroup">
                          <button
                            type="button"
                            className={
                              "msSegBtn" +
                              (!details.wheel.scrollInverted ? " active" : "")
                            }
                            disabled={
                              feedback.mouse.pending ||
                              !details.wheel.scrollInverted
                            }
                            onClick={() =>
                              request("mouse", "scrollInvert", "false")
                            }
                          >
                            Standard
                          </button>
                          <button
                            type="button"
                            className={
                              "msSegBtn" +
                              (details.wheel.scrollInverted ? " active" : "")
                            }
                            disabled={
                              feedback.mouse.pending ||
                              !!details.wheel.scrollInverted
                            }
                            onClick={() =>
                              request("mouse", "scrollInvert", "true")
                            }
                          >
                            Inverted
                          </button>
                        </div>
                      </div>
                    )}

                    {details.wheel?.hasThumbInvert && (
                      <div className="msControlRow">
                        <div>
                          <strong>Thumb wheel</strong>
                          <small>Horizontal scroll direction</small>
                        </div>
                        <div className="msSegmentGroup">
                          <button
                            type="button"
                            className={
                              "msSegBtn" +
                              (!details.wheel.thumbInverted ? " active" : "")
                            }
                            disabled={
                              feedback.mouse.pending ||
                              !details.wheel.thumbInverted
                            }
                            onClick={() =>
                              request("mouse", "thumbInvert", "false")
                            }
                          >
                            Standard
                          </button>
                          <button
                            type="button"
                            className={
                              "msSegBtn" +
                              (details.wheel.thumbInverted ? " active" : "")
                            }
                            disabled={
                              feedback.mouse.pending ||
                              !!details.wheel.thumbInverted
                            }
                            onClick={() =>
                              request("mouse", "thumbInvert", "true")
                            }
                          >
                            Inverted
                          </button>
                        </div>
                      </div>
                    )}

                    {details.easySwitch && (
                      <div className="msControlRow">
                        <div>
                          <strong>Easy-Switch host</strong>
                          <small>Jump to another paired computer</small>
                        </div>
                        <div className="msSegmentGroup">
                          {Array.from(
                            { length: details.easySwitch.hostCount },
                            (_, i) => i + 1,
                          ).map((host) => (
                            <button
                              key={host}
                              type="button"
                              className={
                                "msSegBtn" +
                                (details.easySwitch?.currentHost === host
                                  ? " active"
                                  : "")
                              }
                              disabled={
                                feedback.mouse.pending ||
                                details.easySwitch?.currentHost === host
                              }
                              onClick={() =>
                                request("mouse", "host", String(host))
                              }
                            >
                              Host {host}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* Unified Host Button Bindings — shares Decksmith's Control Pad action engine */}
              <UnifiedMouseBindingsCard
                key={activeMouseId ?? mouse.name ?? "mouse"}
                model={mouse.name}
                vendor={details?.vendor}
                connected
                charging={!!mouse.charging}
                controls={details?.controls ?? []}
                onboardProfile={
                  details?.profiles?.find((p) => p.active) ??
                  details?.profiles?.find(
                    (p) => p.index === details.activeProfile,
                  ) ??
                  details?.profiles?.[0] ??
                  null
                }
                mouseBindings={mouseBindings}
                onSaveMouseBindings={onSaveMouseBindings}
                activeMouseCid={activeMouseCid}
                pages={pages}
                targets={targets}
                currentDpi={mouse.dpi}
                dpiMin={dpiMin}
                dpiMax={dpiMax}
                dpiStep={dpiStep}
              />

              {/* LIGHTSYNC RGB Lighting Studio (only when mouse reports RGB support) */}
              {details?.rgb?.supported && (
                <LightsyncRgbCard
                  rgb={details.rgb}
                  pending={feedback.mouse.pending}
                  onApply={(payload) => request("mouse", "rgb", payload)}
                />
              )}

              {/* Onboard Profiles & Stored Button Ledger */}
              {((details && details.profiles.length > 0) ||
                buttonRows.length > 0) && (
                <section className="msSurface">
                  <div className="msSectionBar">
                    <span className="msMicroLabel">
                      {details && details.profiles.length > 0
                        ? "Onboard profiles & buttons"
                        : "Hardware controls"}
                    </span>
                    <div className="msSectionRight">
                      {details && details.profiles.length > 0 && (
                        <span className="msMicroRight">
                          {details.profiles.filter((p) => p.enabled).length} of{" "}
                          {details.profileCount ?? details.profiles.length}{" "}
                          enabled
                          {canRemapButtons ? " · Click any button to remap" : ""}
                        </span>
                      )}
                      {(details?.mode === "Onboard memory" ||
                        details?.mode === "Host software") && (
                        <div
                          className="msSegmentGroup msCompactSeg"
                          role="group"
                          aria-label="Memory mode"
                        >
                          <button
                            type="button"
                            className={
                              "msSegBtn" +
                              (details.mode === "Onboard memory"
                                ? " active"
                                : "")
                            }
                            disabled={
                              feedback.mouse.pending ||
                              details.mode === "Onboard memory"
                            }
                            title="Run profiles, DPI stages, and buttons natively from onboard memory"
                            onClick={() =>
                              request("mouse", "onboardMode", "true")
                            }
                          >
                            Onboard
                          </button>
                          <button
                            type="button"
                            className={
                              "msSegBtn" +
                              (details.mode === "Host software"
                                ? " active"
                                : "")
                            }
                            disabled={
                              feedback.mouse.pending ||
                              details.mode === "Host software"
                            }
                            title="Delegate mouse profiles to host software"
                            onClick={() =>
                              request("mouse", "onboardMode", "false")
                            }
                          >
                            Host
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {details && details.profiles.length > 0 && (
                    <div className="msProfileToolbar">
                      <div className="msSegmentGroup">
                        {details.profiles.map((p) => {
                          const canEnable = !p.enabled && p.index >= 2;
                          return (
                            <button
                              key={p.index}
                              type="button"
                              className={
                                "msSegBtn" +
                                (p.active ? " active" : "") +
                                (canEnable ? " msSlotOff" : "")
                              }
                              disabled={
                                feedback.mouse.pending ||
                                p.active ||
                                (!p.enabled && !canEnable)
                              }
                              title={
                                canEnable
                                  ? `Click to enable onboard Profile ${p.index}`
                                  : p.active
                                    ? `Profile ${p.index} is active`
                                    : `Switch to onboard Profile ${p.index}`
                              }
                              onClick={() =>
                                canEnable
                                  ? request(
                                      "mouse",
                                      "profileEnable",
                                      JSON.stringify({
                                        profile: p.index,
                                        enabled: true,
                                      }),
                                    )
                                  : request("mouse", "profile", String(p.index))
                              }
                            >
                              P{p.index}
                              {p.enabled && p.reportRateHz
                                ? ` · ${p.reportRateHz}Hz`
                                : !p.enabled
                                  ? " · Off"
                                  : ""}
                            </button>
                          );
                        })}
                      </div>
                      {activeProfile && activeProfile.buttons.length > 0 && (
                        <div className="msSegmentGroup">
                          <button
                            type="button"
                            className={
                              "msSegBtn" + (layer === "normal" ? " active" : "")
                            }
                            onClick={() => setLayer("normal")}
                          >
                            Normal ({activeProfile.buttons.length})
                          </button>
                          <button
                            type="button"
                            className={
                              "msSegBtn" + (layer === "shift" ? " active" : "")
                            }
                            disabled={
                              !canRemapButtons &&
                              activeProfile.shiftButtons.length === 0
                            }
                            onClick={() => setLayer("shift")}
                          >
                            G-Shift ({activeProfile.shiftButtons.length})
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Onboard Flash DPI-Shift Stage Selector (variable — no hardcoded presets) */}
                  {canRemapButtons &&
                    activeProfile &&
                    activeProfile.dpiStages.length > 0 && (
                      <div
                        className="msShiftBar"
                        role="region"
                        aria-label="Onboard DPI Shift stage"
                      >
                        <div className="msShiftInfo">
                          <span className="msShiftIcon" aria-hidden>
                            <Crosshair size={15} />
                          </span>
                          <div className="msShiftCopy">
                            <div className="msShiftTitle">
                              <strong>Onboard DPI-Shift</strong>
                              <span className="msShiftTag">Stored stage</span>
                            </div>
                            <small>
                              Trigger:{" "}
                              <b>
                                {dpiShiftRow
                                  ? `${dpiShiftRow.physicalName ?? dpiShiftRow.keycap} (${dpiShiftRow.keycap})`
                                  : "Assign DPI Shift to any button below"}
                              </b>
                              {" · "}
                              Shifts to{" "}
                              <b>
                                {shiftDpi != null ? `${shiftDpi} DPI` : "—"}
                              </b>{" "}
                              while held
                            </small>
                          </div>
                        </div>
                        <div className="msShiftActions">
                          <label className="msShiftSelect">
                            <span>DPI-Shift stage</span>
                            <select
                              aria-label="Hold-to-slow DPI stage"
                              value={activeProfile.shiftDpiIndex}
                              disabled={feedback.mouse.pending}
                              onChange={(e) =>
                                saveShiftStage(Number(e.target.value))
                              }
                            >
                              {activeProfile.dpiStages.map((v, i) => (
                                <option key={i} value={i}>
                                  {v} DPI (Stage {i + 1})
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                      </div>
                    )}

                  {buttonRows.length > 0 && (
                    <div className="msKeyLedger">
                      {buttonRows.map((row) => {
                        const isEditing =
                          canRemapButtons &&
                          row.btnIndex != null &&
                          editingButton === row.btnIndex;
                        const isCustomAction =
                          isEditing && !KNOWN_ACTION_VALUES.has(selectedAction);
                        return (
                          <div
                            key={row.key}
                            className={
                              "msLedgerItem" +
                              (canRemapButtons && row.btnIndex != null
                                ? " editable"
                                : "") +
                              (isEditing ? " editing" : "")
                            }
                          >
                            {canRemapButtons && row.btnIndex != null ? (
                              <button
                                type="button"
                                className="msLedgerRowBtn"
                                aria-expanded={isEditing}
                                data-mouse-btn={`${layer}-${row.btnIndex}`}
                                onClick={() => openButtonEditor(row)}
                              >
                                <kbd className="msKeycap">{row.keycap}</kbd>
                                <span className="msBtnLabels">
                                  {row.physicalName && (
                                    <span className="msBtnPhysical">
                                      {row.physicalName}
                                    </span>
                                  )}
                                  <span
                                    className={
                                      "msBtnAction" +
                                      (row.inherited ? " inherited" : "")
                                    }
                                  >
                                    {row.action}
                                  </span>
                                </span>
                                <Pencil
                                  size={12}
                                  className="msEditHint"
                                  aria-hidden
                                />
                              </button>
                            ) : (
                              <div className="msLedgerRow">
                                <kbd className="msKeycap">{row.keycap}</kbd>
                                <span className="msBtnLabels">
                                  {row.physicalName && (
                                    <span className="msBtnPhysical">
                                      {row.physicalName}
                                    </span>
                                  )}
                                  <span className="msBtnAction">
                                    {row.action}
                                  </span>
                                </span>
                              </div>
                            )}

                            {isEditing && row.btnIndex != null && (
                              <div className="msBtnEditor">
                                <div className="msBtnEditorRow">
                                  <select
                                    aria-label={`Action for ${row.physicalName ?? row.keycap} (${layer})`}
                                    value={selectedAction}
                                    onChange={(e) =>
                                      setSelectedAction(e.target.value)
                                    }
                                  >
                                    {isCustomAction && (
                                      <optgroup label="Current">
                                        <option value={selectedAction}>
                                          {selectedAction}
                                        </option>
                                      </optgroup>
                                    )}
                                    {MOUSE_BUTTON_ACTION_GROUPS.map((grp) => (
                                      <optgroup
                                        key={grp.group}
                                        label={grp.group}
                                      >
                                        {grp.options.map((opt) => (
                                          <option
                                            key={opt.value}
                                            value={opt.value}
                                          >
                                            {opt.label ?? opt.value}
                                          </option>
                                        ))}
                                      </optgroup>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    className="primary msBtnSave"
                                    disabled={feedback.mouse.pending}
                                    onClick={() =>
                                      saveButtonMapping(
                                        row.btnIndex!,
                                        selectedAction,
                                      )
                                    }
                                  >
                                    <Check size={13} />
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    className="soft msBtnCancel"
                                    aria-label="Cancel button edit"
                                    onClick={() => setEditingButton(null)}
                                  >
                                    <X size={13} />
                                  </button>
                                </div>
                                <small className="msBridgeHint">
                                  Map to F13–F20 to bind Tap / Hold / Double-Tap
                                  in Controllers
                                </small>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right Inspector Panel — matches Decksmith's Key Inspector geometry */}
      <aside className="wsAside">
        <div className="inspectHeader row">
          <div className="mini msMiniBadge">
            <Mouse size={20} color="#fafaf9" />
          </div>
          <div className="title">
            <small>
              {details
                ? `${(details.vendor || "LOGITECH").toUpperCase()} · ${details.transport.toUpperCase()}`
                : "MOUSE INSPECTOR"}
            </small>
            <h2 title={mouse?.name || undefined}>
              {mouse?.name ? shortMouseName(mouse.name) : "No mouse connected"}
            </h2>
          </div>
        </div>

        <div className="wsAsideScroll">
          {mouse &&
            details?.canEditOnboard &&
            activeProfile &&
            details.dpiMin != null &&
            details.dpiMax != null &&
            details.dpiStep != null && (
              <OnboardProfilePanel
                profile={activeProfile}
                min={details.dpiMin}
                max={details.dpiMax}
                step={details.dpiStep}
                supportedRates={details.supportedReportRates}
                pending={feedback.mouse.pending}
                onSave={(payload) => request("mouse", "saveProfile", payload)}
              />
            )}

          {inputs.length > 0 && (
            <section className="msAsideBlock">
              <h3>Keyboards &amp; Bluetooth</h3>
              <InputLedger inputs={inputs} />
            </section>
          )}

          {/* Power-User Second Layer: Hardware specs & Software Tap/Hold/Chord bridge */}
          <details className="msPowerDetails">
            <summary className="msPowerSummary">
              <span>
                <strong>Power-user tools</strong>
                <small>Hardware specs &amp; Tap / Hold / Chord bridge</small>
              </span>
              <ChevronDown size={15} className="msPowerChev" aria-hidden />
            </summary>

            {details && (
              <section className="msAsideBlock msPowerBlock">
                <h3>Hardware specs</h3>
                <dl className="msSpecList">
                  {details.firmware && (
                    <>
                      <dt>Firmware</dt>
                      <dd>{details.firmware}</dd>
                    </>
                  )}
                  {details.dpiMin != null && details.dpiMax != null && (
                    <>
                      <dt>Sensor</dt>
                      <dd>
                        {details.dpiMin}–{details.dpiMax.toLocaleString()} DPI
                      </dd>
                    </>
                  )}
                  {details.supportedReportRates.length > 0 && (
                    <>
                      <dt>Polling</dt>
                      <dd>
                        {details.supportedReportRates.length > 2
                          ? `${details.supportedReportRates[0]}–${details.supportedReportRates[details.supportedReportRates.length - 1]} Hz`
                          : `${details.supportedReportRates.join(" / ")} Hz`}
                      </dd>
                    </>
                  )}
                  {details.profileCount != null && (
                    <>
                      <dt>Onboard</dt>
                      <dd>{details.profileCount} profiles · 5 DPI stages</dd>
                    </>
                  )}
                  {details.buttonCount != null && (
                    <>
                      <dt>Controls</dt>
                      <dd>{details.buttonCount}+ hardware buttons</dd>
                    </>
                  )}
                </dl>
                {details.features.length > 0 && (
                  <div className="msSpecCaps">
                    {details.features.join(" · ")}
                  </div>
                )}
              </section>
            )}

            <section className="msAsideBlock msPowerBlock">
              <h3>Button automation</h3>
              <p className="msCaption">
                Software Tap / Hold / Double-Tap &amp; Chord bridge: map onboard
                buttons to F13–F20, then assign gestures to shortcuts, lighting
                or pad pages.
              </p>
              <button className="soft fullBtn" onClick={openControllers}>
                <Grid2X2 size={14} />
                Open button bindings
              </button>
            </section>
          </details>
        </div>
      </aside>
    </main>
  );
}
