import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Lightbulb,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { StepListEditor } from "./ActionEditor";
import {
  validStep,
  type MouseBinding,
  type Page,
  type Step,
  type TargetMap,
} from "./model";
import {
  resolveHardwareAction,
  type MousePinControl,
} from "./MousePinMap";
import type { MouseProfileInfo } from "./Widgets";

type QuickPreset = {
  id: string;
  label: string;
  hint?: string;
  step: Step;
};

const MEDIA_PRESETS: QuickPreset[] = [
  { id: "play", label: "Play / Pause", step: { kind: "media", value: "Play / pause" } },
  { id: "mute", label: "Mute", step: { kind: "media", value: "Mute" } },
  { id: "vol-up", label: "Vol +", step: { kind: "media", value: "Volume up" } },
  { id: "vol-down", label: "Vol −", step: { kind: "media", value: "Volume down" } },
  { id: "next", label: "Next", step: { kind: "media", value: "Next track" } },
  { id: "prev", label: "Prev", step: { kind: "media", value: "Previous track" } },
];

const SYSTEM_PRESETS: QuickPreset[] = [
  { id: "copy", label: "Copy", hint: "Ctrl+C", step: { kind: "hotkey", value: "Ctrl+C" } },
  { id: "paste", label: "Paste", hint: "Ctrl+V", step: { kind: "hotkey", value: "Ctrl+V" } },
  { id: "undo", label: "Undo", hint: "Ctrl+Z", step: { kind: "hotkey", value: "Ctrl+Z" } },
  { id: "snip", label: "Screenshot", hint: "Win+Shift+S", step: { kind: "hotkey", value: "Win+Shift+S" } },
  { id: "alttab", label: "Switch App", hint: "Alt+Tab", step: { kind: "hotkey", value: "Alt+Tab" } },
  { id: "desktop", label: "Desktop", hint: "Win+D", step: { kind: "hotkey", value: "Win+D" } },
  { id: "lock", label: "Lock PC", step: { kind: "app", value: "Lock PC" } },
];

function stepsMatchSingle(steps: Step[], target: Step): boolean {
  return (
    steps.length === 1 &&
    steps[0].kind === target.kind &&
    steps[0].value.toLowerCase() === target.value.toLowerCase()
  );
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function QuickActionGrid({
  currentSteps,
  pages,
  hasLight,
  onPickStep,
}: {
  currentSteps: Step[];
  pages: Page[];
  hasLight?: boolean;
  onPickStep: (step: Step) => void;
}) {
  return (
    <div className="qaPalette" role="group" aria-label="One-click actions">
      <div className="qaGroup">
        <span className="qaGroupLabel">MEDIA</span>
        <div className="qaChips">
          {MEDIA_PRESETS.map((p) => {
            const active = stepsMatchSingle(currentSteps, p.step);
            return (
              <button
                key={p.id}
                type="button"
                className={"qaChip" + (active ? " active" : "")}
                aria-pressed={active}
                onClick={() => onPickStep(p.step)}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="qaGroup">
        <span className="qaGroupLabel">SHORTCUTS</span>
        <div className="qaChips">
          {SYSTEM_PRESETS.map((p) => {
            const active = stepsMatchSingle(currentSteps, p.step);
            return (
              <button
                key={p.id}
                type="button"
                className={"qaChip" + (active ? " active" : "")}
                aria-pressed={active}
                title={p.hint ? `${p.label} (${p.hint})` : p.label}
                onClick={() => onPickStep(p.step)}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>

      {(pages.length > 1 || hasLight) && (
        <div className="qaGroup">
          <span className="qaGroupLabel">DESK</span>
          <div className="qaChips">
            {hasLight && (
              <button
                type="button"
                className={
                  "qaChip" +
                  (stepsMatchSingle(currentSteps, {
                    kind: "light",
                    value: "toggle",
                  })
                    ? " active"
                    : "")
                }
                aria-pressed={stepsMatchSingle(currentSteps, {
                  kind: "light",
                  value: "toggle",
                })}
                onClick={() => onPickStep({ kind: "light", value: "toggle" })}
              >
                <Lightbulb size={11} aria-hidden />
                Toggle Light
              </button>
            )}
            {pages.length > 1 &&
              pages.slice(0, 6).map((pg) => {
                const step: Step = { kind: "page", value: pg.id };
                const active = stepsMatchSingle(currentSteps, step);
                return (
                  <button
                    key={pg.id}
                    type="button"
                    className={"qaChip" + (active ? " active" : "")}
                    aria-pressed={active}
                    onClick={() => onPickStep(step)}
                  >
                    Page · {pg.name}
                  </button>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
}

export function InstantMouseButtonEditor({
  control,
  binding,
  allBindings,
  onSaveBindings,
  onboardProfile,
  model,
  vendor,
  isOnboardLocked,
  onEnableHostMode,
  pages,
  targets,
  hasLight,
  currentDpi,
  dpiMin,
  dpiMax,
  dpiStep,
}: {
  control: MousePinControl;
  binding: MouseBinding | undefined;
  allBindings: MouseBinding[];
  onSaveBindings: (next: MouseBinding[]) => void;
  onboardProfile?: MouseProfileInfo | null;
  model?: string | null;
  vendor?: string | null;
  isOnboardLocked?: boolean;
  onEnableHostMode?: () => void;
  pages: Page[];
  targets: TargetMap;
  hasLight?: boolean;
  currentDpi: number | null;
  dpiMin: number;
  dpiMax: number;
  dpiStep: number;
}) {
  const holdMin = Math.max(100, dpiMin);
  const holdMax = Math.min(35000, dpiMax);
  const holdStep = Math.max(1, dpiStep);
  const holdSliderMax = Math.min(holdMax, 6400);

  const suggestedHold = clamp(
    Math.round(((currentDpi ?? 1200) / 2) / holdStep) * holdStep || holdMin,
    holdMin,
    holdMax,
  );

  const [tab, setTab] = useState<"default" | "holdDpi" | "action">(
    !binding ? "default" : binding.mode === "holdDpi" ? "holdDpi" : "action",
  );
  const [holdDpiText, setHoldDpiText] = useState<string>(
    String(binding?.mode === "holdDpi" && binding.holdDpi ? binding.holdDpi : suggestedHold),
  );
  const [customSteps, setCustomSteps] = useState<Step[]>(
    binding?.mode === "steps" && binding.steps ? binding.steps.map((s) => ({ ...s })) : [],
  );
  const [showCustomBuilder, setShowCustomBuilder] = useState<boolean>(false);
  const [flash, setFlash] = useState<string>("");
  const flashTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!binding) {
      setTab("default");
      setHoldDpiText(String(suggestedHold));
      setCustomSteps([]);
      setShowCustomBuilder(false);
    } else if (binding.mode === "holdDpi") {
      setTab("holdDpi");
      setHoldDpiText(String(binding.holdDpi ?? suggestedHold));
      setCustomSteps([]);
      setShowCustomBuilder(false);
    } else {
      setTab("action");
      const nextSteps = binding.steps ? binding.steps.map((s) => ({ ...s })) : [];
      setCustomSteps(nextSteps);
      const isQuickPreset =
        nextSteps.length === 1 &&
        (MEDIA_PRESETS.some((p) => stepsMatchSingle(nextSteps, p.step)) ||
          SYSTEM_PRESETS.some((p) => stepsMatchSingle(nextSteps, p.step)) ||
          nextSteps[0].kind === "page" ||
          (nextSteps[0].kind === "light" && nextSteps[0].value === "toggle"));
      setShowCustomBuilder(nextSteps.length > 0 && !isQuickPreset);
    }
  }, [control.cid, binding?.mode, binding?.holdDpi]);

  useEffect(
    () => () => {
      if (flashTimer.current != null) window.clearTimeout(flashTimer.current);
    },
    [],
  );

  function pulse(msg: string) {
    setFlash(msg);
    if (flashTimer.current != null) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(""), 1500);
  }

  function ensureHostMode() {
    if (isOnboardLocked && onEnableHostMode) {
      onEnableHostMode();
    }
  }

  function formatCid(cid: number): string {
    return "0x" + cid.toString(16).toUpperCase().padStart(4, "0");
  }

  function applyDefault() {
    setTab("default");
    if (binding) {
      onSaveBindings(allBindings.filter((b) => b.cid !== control.cid));
      pulse("Hardware default restored");
    }
  }

  function applyHoldDpi(value: number) {
    const clamped = clamp(Math.round(value), holdMin, holdMax);
    setHoldDpiText(String(clamped));
    ensureHostMode();
    const without = allBindings.filter((b) => b.cid !== control.cid);
    onSaveBindings([
      ...without,
      {
        cid: control.cid,
        name: control.name.trim().slice(0, 40) || formatCid(control.cid),
        mode: "holdDpi",
        holdDpi: clamped,
      },
    ]);
    pulse(isOnboardLocked ? `Hold ${clamped} DPI · Host Mode` : `Hold ${clamped} DPI`);
  }

  function applySteps(nextSteps: Step[], label?: string) {
    setCustomSteps(nextSteps);
    if (
      nextSteps.length > 0 &&
      nextSteps.every((s) => validStep(s, pages, targets))
    ) {
      ensureHostMode();
      const without = allBindings.filter((b) => b.cid !== control.cid);
      onSaveBindings([
        ...without,
        {
          cid: control.cid,
          name: control.name.trim().slice(0, 40) || formatCid(control.cid),
          mode: "steps",
          steps: nextSteps,
        },
      ]);
      pulse(
        label
          ? isOnboardLocked
            ? `${label} · Host Mode`
            : label
          : isOnboardLocked
            ? "Applied · Host Mode"
            : "Applied",
      );
    }
  }

  const parsedHold = Number(holdDpiText);
  const holdValid =
    /^[1-9]\d{2,4}$/.test(holdDpiText.trim()) &&
    parsedHold >= holdMin &&
    parsedHold <= holdMax;
  const holdSliderVal = clamp(
    Number.isFinite(parsedHold) && parsedHold > 0 ? parsedHold : suggestedHold,
    holdMin,
    holdSliderMax,
  );
  const holdProgress =
    ((holdSliderVal - holdMin) / Math.max(1, holdSliderMax - holdMin)) * 100;

  const hwDefault = resolveHardwareAction(
    control,
    onboardProfile,
    model,
    vendor,
  );

  return (
    <div className="qaEditor">
      <div className="qaModeHead">
        <div
          className="dhInspectorMode"
          role="group"
          aria-label={`Action mode for ${control.name}`}
        >
          <button
            type="button"
            aria-pressed={tab === "default"}
            className={"dhInspectorModeBtn" + (tab === "default" ? " active" : "")}
            onClick={applyDefault}
          >
            Default
          </button>
          <button
            type="button"
            aria-pressed={tab === "holdDpi"}
            className={"dhInspectorModeBtn" + (tab === "holdDpi" ? " active" : "")}
            onClick={() => {
              setTab("holdDpi");
              const val = holdValid ? parsedHold : suggestedHold;
              applyHoldDpi(val);
            }}
          >
            <Crosshair size={11} aria-hidden />
            Hold to Slow
          </button>
          <button
            type="button"
            aria-pressed={tab === "action"}
            className={"dhInspectorModeBtn" + (tab === "action" ? " active" : "")}
            onClick={() => setTab("action")}
          >
            <Sparkles size={11} aria-hidden />
            Action
          </button>
        </div>

        {flash && (
          <span className="qaFlash" role="status">
            <Check size={11} aria-hidden />
            {flash}
          </span>
        )}
      </div>

      {tab === "default" && (
        <p className="msCaption">
          Hardware default: <strong>{hwDefault}</strong>. Runs directly on the
          mouse with zero host latency.
        </p>
      )}

      {tab === "holdDpi" && (
        <div className="dhHoldDpiPanel">
          <div className="msAsideHead">
            <span className="msMicroLabel">VARIABLE DPI WHILE HELD</span>
            <span className="msMicroRight">
              {holdMin}–{holdMax.toLocaleString()}
            </span>
          </div>
          <div className="msSliderLine">
            <input
              aria-label="Hold-to-DPI slider"
              className="msRange"
              type="range"
              min={holdMin}
              max={holdSliderMax}
              step={holdStep}
              value={holdSliderVal}
              style={
                {
                  "--progress": `${clamp(holdProgress, 0, 100)}%`,
                } as CSSProperties
              }
              onChange={(e) => setHoldDpiText(e.target.value)}
              onPointerUp={(e) => applyHoldDpi(Number(e.currentTarget.value))}
              onKeyUp={(e) => applyHoldDpi(Number(e.currentTarget.value))}
            />
            <div className="msHoldDpiField">
              <input
                aria-label="Hold-to-DPI value"
                className="msDpiBox"
                type="number"
                min={holdMin}
                max={holdMax}
                step={holdStep}
                value={holdDpiText}
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^\d]/g, "").slice(0, 5);
                  setHoldDpiText(raw);
                }}
                onBlur={() => {
                  if (holdValid) applyHoldDpi(parsedHold);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && holdValid) {
                    e.preventDefault();
                    applyHoldDpi(parsedHold);
                  }
                }}
              />
              <span className="msUnit">DPI</span>
            </div>
          </div>
          {!holdValid && (
            <small className="error" role="alert">
              Enter a DPI between {holdMin} and {holdMax.toLocaleString()}.
            </small>
          )}
          <p className="msCaption">
            Applies instantly. Drops or raises sensitivity while held, then
            restores your live DPI on release.
          </p>
        </div>
      )}

      {tab === "action" && (
        <div className="qaActionStack">
          <QuickActionGrid
            currentSteps={customSteps}
            pages={pages}
            hasLight={hasLight}
            onPickStep={(step) => applySteps([step], "Applied")}
          />

          <div className="qaCustomDisclosure">
            <button
              type="button"
              className="qaCustomToggle"
              aria-expanded={showCustomBuilder}
              onClick={() => setShowCustomBuilder((v) => !v)}
            >
              {showCustomBuilder ? (
                <ChevronDown size={13} aria-hidden />
              ) : (
                <ChevronRight size={13} aria-hidden />
              )}
              <SlidersHorizontal size={12} aria-hidden />
              <span>Custom shortcut or multi-step sequence</span>
              {customSteps.length > 1 && (
                <span className="qaStepBadge">{customSteps.length} steps</span>
              )}
            </button>

            {showCustomBuilder && (
              <div className="qaCustomBody">
                <StepListEditor
                  targets={targets}
                  list={customSteps}
                  pages={pages}
                  set={(next) => applySteps(next)}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
