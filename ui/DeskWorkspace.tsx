import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import {
  Activity,
  ArrowRight,
  Battery,
  BatteryCharging,
  BatteryWarning,
  Check,
  ChevronRight,
  Footprints,
  Grid2X2,
  Layers,
  Lightbulb,
  Mouse,
  Pencil,
  Plug,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Thermometer,
  Trash2,
  X,
} from "lucide-react";
import type { useAccessories } from "./Accessories";
import { StepListEditor } from "./ActionEditor";
import type { DeskPresence, RuntimeInfo } from "./bridge";
import type { DeckHardwareModel } from "./DeckHardware";
import { InputLedger, deskInputs } from "./DeskHome";
import { Glyph } from "./icons";
import {
  kelvinColor,
  kelvinTag,
  kelvinTrackFill,
} from "./LightsWorkspace";
import {
  defaultDeskProfiles,
  deskProfileSchema,
  empty,
  ink,
  profileAppSchema,
  validStep,
  type DeskProfile,
  type Face,
  type MouseBinding,
  type Page,
  type Step,
  type TargetMap,
} from "./model";
import {
  defaultMouseControls,
  MousePinMap,
  resolveHardwareAction,
  type MousePinControl,
} from "./MousePinMap";
import { MouseSilhouette, shortMouseName } from "./MouseWorkspace";
import { WidgetPicker } from "./Widgets";
import "./desk-workspace.css";

const RGB_EFFECT_OPTIONS = [
  { value: "Off", label: "Off" },
  { value: "Fixed", label: "Static" },
  { value: "Breathing", label: "Breathing" },
  { value: "Cycle", label: "Cycle" },
] as const;

type DeskSelection =
  | { kind: "deckKey"; index: number }
  | { kind: "mousePin"; control: MousePinControl };

type PinMode = "native" | "holdDpi" | "steps";

type ProfileDraft = {
  id: string | null;
  name: string;
  pageId: string;
  mouseProfile: string;
  mouseDpi: string;
  lightMode: "unchanged" | "on" | "off";
  lightBrightness: string;
  lightKelvin: string;
  app: string;
};

function formatCid(cid: number): string {
  return "0x" + cid.toString(16).toUpperCase().padStart(4, "0");
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function draftFromProfile(profile?: DeskProfile): ProfileDraft {
  if (!profile) {
    return {
      id: null,
      name: "",
      pageId: "",
      mouseProfile: "",
      mouseDpi: "",
      lightMode: "unchanged",
      lightBrightness: "60",
      lightKelvin: "4500",
      app: "",
    };
  }
  return {
    id: profile.id,
    name: profile.name,
    pageId: profile.pageId ?? "",
    mouseProfile: profile.mouseProfile ? String(profile.mouseProfile) : "",
    mouseDpi: profile.mouseDpi ? String(profile.mouseDpi) : "",
    lightMode: !profile.light
      ? "unchanged"
      : profile.light.on
        ? "on"
        : "off",
    lightBrightness: String(profile.light?.brightness ?? 60),
    lightKelvin: String(profile.light?.kelvin ?? 4500),
    app: profile.app ?? "",
  };
}

function slugifyProfileId(name: string, existing: DeskProfile[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "profile";
  const taken = new Set(existing.map((p) => p.id));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`.slice(0, 40);
}

function profileBadges(profile: DeskProfile, pages: Page[]): string[] {
  const items: string[] = [];
  if (profile.mouseProfile) items.push(`P${profile.mouseProfile}`);
  if (profile.mouseDpi) items.push(`${profile.mouseDpi} DPI`);
  if (profile.light) {
    items.push(
      profile.light.on
        ? `Light ${profile.light.brightness ?? 60}%`
        : "Light Off",
    );
  }
  if (!items.length && profile.pageId) {
    const pageName = pages.find((p) => p.id === profile.pageId)?.name;
    if (pageName) items.push(pageName);
  }
  if (profile.app) items.push(profile.app);
  return items;
}

export function DeskWorkspace({
  accessories,
  desk,
  runtime,
  activePage,
  pages,
  targets,
  mouseBindings,
  activeMouseCid,
  deskProfiles,
  activeDeskProfile,
  followApps,
  onSelectPage,
  onUpdateKey,
  onSaveMouseBindings,
  onApplyDeskProfile,
  onSaveDeskProfiles,
  onToggleFollowApps,
  deckConnected,
  deckModel,
  onOpenWorkspace,
  onOpenControllers,
  onOpenDevices,
  onReloadCatalogs,
  onRollbackOverlay,
}: {
  accessories: ReturnType<typeof useAccessories>;
  desk: DeskPresence | null;
  runtime: RuntimeInfo | null;
  activePage: Page;
  pages: Page[];
  targets: TargetMap;
  mouseBindings: MouseBinding[];
  activeMouseCid: number | null;
  deskProfiles: DeskProfile[];
  activeDeskProfile?: string;
  followApps?: boolean;
  onSelectPage: (id: string) => void;
  onUpdateKey: (keyIndex: number, patch: Partial<Face>) => void;
  onSaveMouseBindings: (next: MouseBinding[]) => void;
  onApplyDeskProfile: (profile: DeskProfile) => void;
  onSaveDeskProfiles: (profiles: DeskProfile[]) => void;
  onToggleFollowApps?: (enabled: boolean) => void;
  deckConnected: boolean;
  deckModel: DeckHardwareModel;
  onOpenWorkspace: (ws: "desk" | "mouse" | "lights" | "deck") => void;
  onOpenControllers: () => void;
  onOpenDevices: () => void;
  onReloadCatalogs?: () => void;
  onRollbackOverlay?: () => void;
}) {
  const {
    data: { mouse, light, bluetooth },
    activeMouseId,
    feedback,
    request,
    clearError,
  } = accessories;

  const [advanced, setAdvanced] = useState(false);
  const [reloaded, setReloaded] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [draftError, setDraftError] = useState("");

  // Shared Unified Inspector selection (either a Stream Deck key or a Mouse Pin)
  const [selection, setSelection] = useState<DeskSelection>({
    kind: "deckKey",
    index: 0,
  });

  // Live Key Light inline slider state
  const [lightBrightness, setLightBrightness] = useState<number>(
    light?.brightness ?? 70,
  );
  const [lightKelvin, setLightKelvin] = useState<number>(light?.kelvin ?? 4500);
  const brightnessTimerRef = useRef<number | null>(null);
  const kelvinTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!light) return;
    if (brightnessTimerRef.current == null) {
      setLightBrightness(light.brightness);
    }
    if (kelvinTimerRef.current == null) {
      setLightKelvin(light.kelvin);
    }
  }, [light?.brightness, light?.kelvin]);

  useEffect(() => {
    return () => {
      if (brightnessTimerRef.current != null)
        window.clearTimeout(brightnessTimerRef.current);
      if (kelvinTimerRef.current != null)
        window.clearTimeout(kelvinTimerRef.current);
    };
  }, []);

  function commitBrightness(val: number, immediate = false) {
    const clamped = clamp(Math.round(val), 5, 100);
    setLightBrightness(clamped);
    if (brightnessTimerRef.current != null) {
      window.clearTimeout(brightnessTimerRef.current);
      brightnessTimerRef.current = null;
    }
    if (immediate) {
      request("light", "apply", `brightness:${clamped}`);
    } else {
      brightnessTimerRef.current = window.setTimeout(() => {
        brightnessTimerRef.current = null;
        request("light", "apply", `brightness:${clamped}`);
      }, 140);
    }
  }

  function commitKelvin(val: number, immediate = false) {
    const clamped = clamp(Math.round(val / 100) * 100, 2900, 7000);
    setLightKelvin(clamped);
    if (kelvinTimerRef.current != null) {
      window.clearTimeout(kelvinTimerRef.current);
      kelvinTimerRef.current = null;
    }
    if (immediate) {
      request("light", "apply", `temperature:${clamped}`);
    } else {
      kelvinTimerRef.current = window.setTimeout(() => {
        kelvinTimerRef.current = null;
        request("light", "apply", `temperature:${clamped}`);
      }, 140);
    }
  }

  // Live Variable DPI inline state (no hardcoded presets!)
  const details = mouse?.details ?? null;
  const isOnboardLocked = details?.mode === "Onboard memory";
  const activeOnboardProfile =
    details?.profiles?.find((p) => p.active) ??
    details?.profiles?.find((p) => p.index === details.activeProfile) ??
    details?.profiles?.[0] ??
    null;
  const dpiMin = details?.dpiMin ?? 100;
  const dpiMax = details?.dpiMax ?? 25600;
  const dpiStep = Math.max(1, details?.dpiStep ?? 50);

  const [liveDpiText, setLiveDpiText] = useState<string>(
    String(mouse?.dpi ?? 1600),
  );
  useEffect(() => {
    if (mouse?.dpi != null) setLiveDpiText(String(mouse.dpi));
  }, [mouse?.dpi]);

  const parsedLiveDpi = Number(liveDpiText);
  const liveDpiValid =
    /^[1-9]\d{2,4}$/.test(liveDpiText.trim()) &&
    parsedLiveDpi >= dpiMin &&
    parsedLiveDpi <= dpiMax;
  const liveDpiSliderVal = clamp(
    Number.isFinite(parsedLiveDpi) && parsedLiveDpi > 0
      ? parsedLiveDpi
      : (mouse?.dpi ?? 1600),
    dpiMin,
    dpiMax,
  );
  const liveDpiProgress =
    ((liveDpiSliderVal - dpiMin) / Math.max(1, dpiMax - dpiMin)) * 100;

  function applyLiveDpi() {
    if (!mouse?.canSetDpi || !liveDpiValid || feedback.mouse.pending) return;
    request("mouse", "apply", String(parsedLiveDpi));
  }

  // Mouse Pin Inspector draft state
  const [pinMode, setPinMode] = useState<PinMode>("native");
  const [pinHoldDpiText, setPinHoldDpiText] = useState<string>("600");
  const [pinSteps, setPinSteps] = useState<Step[]>([]);
  const [pinSavedFlash, setPinSavedFlash] = useState(false);

  const bindingByCid = new Map<number, MouseBinding>();
  for (const b of mouseBindings) bindingByCid.set(b.cid, b);

  const selectedPinCid =
    selection.kind === "mousePin" ? selection.control.cid : null;
  const selectedPinExisting =
    selectedPinCid != null ? bindingByCid.get(selectedPinCid) : undefined;

  useEffect(() => {
    if (selection.kind !== "mousePin") return;
    const existing = mouseBindings.find((b) => b.cid === selection.control.cid);
    const suggestedHold = clamp(
      Math.round(((mouse?.dpi ?? 1200) / 2) / dpiStep) * dpiStep || dpiMin,
      dpiMin,
      dpiMax,
    );
    if (!existing) {
      setPinMode("native");
      setPinHoldDpiText(String(suggestedHold));
      setPinSteps([]);
    } else if (existing.mode === "holdDpi") {
      setPinMode("holdDpi");
      setPinHoldDpiText(String(existing.holdDpi ?? suggestedHold));
      setPinSteps([]);
    } else {
      setPinMode("steps");
      setPinHoldDpiText(String(suggestedHold));
      setPinSteps(existing.steps ? existing.steps.map((s) => ({ ...s })) : []);
    }
    setPinSavedFlash(false);
  }, [selectedPinCid, mouseBindings]);

  const parsedPinHoldDpi = Number(pinHoldDpiText);
  const pinHoldDpiValid =
    /^[1-9]\d{2,4}$/.test(pinHoldDpiText.trim()) &&
    parsedPinHoldDpi >= dpiMin &&
    parsedPinHoldDpi <= dpiMax;
  const pinHoldSliderVal = clamp(
    Number.isFinite(parsedPinHoldDpi) && parsedPinHoldDpi > 0
      ? parsedPinHoldDpi
      : dpiMin,
    dpiMin,
    dpiMax,
  );
  const pinHoldProgress =
    ((pinHoldSliderVal - dpiMin) / Math.max(1, dpiMax - dpiMin)) * 100;

  const pinStepsValid =
    pinSteps.length > 0 && pinSteps.every((s) => validStep(s, pages, targets));

  const canSavePin =
    pinMode === "native" ||
    (pinMode === "holdDpi" && pinHoldDpiValid) ||
    (pinMode === "steps" && pinStepsValid);

  function savePinBinding(ctrl: MousePinControl) {
    if (!canSavePin) return;
    const without = mouseBindings.filter((b) => b.cid !== ctrl.cid);
    if (pinMode === "native") {
      onSaveMouseBindings(without);
    } else {
      if (isOnboardLocked) {
        request("mouse", "onboardMode", "false");
      }
      if (pinMode === "holdDpi") {
        onSaveMouseBindings([
          ...without,
          {
            cid: ctrl.cid,
            name: ctrl.name.trim().slice(0, 40) || formatCid(ctrl.cid),
            mode: "holdDpi",
            holdDpi: parsedPinHoldDpi,
          },
        ]);
      } else {
        onSaveMouseBindings([
          ...without,
          {
            cid: ctrl.cid,
            name: ctrl.name.trim().slice(0, 40) || formatCid(ctrl.cid),
            mode: "steps",
            steps: pinSteps,
          },
        ]);
      }
    }
    setPinSavedFlash(true);
    window.setTimeout(() => setPinSavedFlash(false), 1600);
  }

  // Desk Profile CRUD helpers
  function startNewProfile() {
    setDraft(draftFromProfile());
    setDraftError("");
  }

  function startEditProfile(profile: DeskProfile) {
    setDraft(draftFromProfile(profile));
    setDraftError("");
  }

  function deleteProfile(id: string) {
    if (deskProfiles.length <= 1) return;
    const next = deskProfiles.filter((p) => p.id !== id);
    onSaveDeskProfiles(next);
    if (draft?.id === id) setDraft(null);
  }

  function submitDraft(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const trimmedName = draft.name.trim();
    if (!trimmedName) {
      setDraftError("Enter a profile name.");
      return;
    }
    const trimmedApp = draft.app.trim();
    if (trimmedApp && !profileAppSchema.safeParse(trimmedApp).success) {
      setDraftError("Enter just the .exe name, like Valorant.exe.");
      return;
    }
    const dpiVal = draft.mouseDpi.trim() ? Number(draft.mouseDpi) : undefined;
    if (
      dpiVal !== undefined &&
      (!Number.isInteger(dpiVal) || dpiVal < 100 || dpiVal > 35000)
    ) {
      setDraftError("DPI must be a whole number from 100 to 35000.");
      return;
    }
    const mpVal = draft.mouseProfile ? Number(draft.mouseProfile) : undefined;
    const profileLight =
      draft.lightMode === "unchanged"
        ? undefined
        : draft.lightMode === "off"
          ? { on: false }
          : {
              on: true,
              brightness: clamp(
                Math.round(Number(draft.lightBrightness) || 60),
                1,
                100,
              ),
              kelvin: clamp(
                Math.round(Number(draft.lightKelvin) || 4500),
                2900,
                7000,
              ),
            };
    const id = draft.id ?? slugifyProfileId(trimmedName, deskProfiles);
    const candidate: DeskProfile = {
      id,
      name: trimmedName,
      ...(draft.pageId ? { pageId: draft.pageId } : {}),
      ...(mpVal != null ? { mouseProfile: mpVal } : {}),
      ...(dpiVal != null ? { mouseDpi: dpiVal } : {}),
      ...(profileLight ? { light: profileLight } : {}),
      ...(trimmedApp ? { app: trimmedApp } : {}),
    };
    const parsed = deskProfileSchema.safeParse(candidate);
    if (!parsed.success) {
      setDraftError("Check profile settings and try again.");
      return;
    }
    const exists = deskProfiles.some((p) => p.id === id);
    const next = exists
      ? deskProfiles.map((p) => (p.id === id ? parsed.data : p))
      : [...deskProfiles, parsed.data];
    onSaveDeskProfiles(next);
    setDraft(null);
    setDraftError("");
  }

  // Hardware presence synthesis
  const detectedMice = desk?.mice ?? [];
  const detectedDecks = desk?.decks ?? [];
  const detectedKeyboards = desk?.keyboards ?? [];
  const btDevices =
    bluetooth && bluetooth.length > 0 ? bluetooth : (desk?.bluetooth ?? []);

  const inputs = deskInputs(detectedKeyboards, btDevices);
  const hasPhysicalDeck = Boolean(deckConnected || detectedDecks.length > 0);
  const primaryDeckName = detectedDecks[0]?.name || deckModel.shortName;

  const connectedCount =
    (mouse ? Math.max(1, detectedMice.length) : detectedMice.length) +
    (hasPhysicalDeck ? Math.max(1, detectedDecks.length) : 0) +
    (light ? 1 : 0) +
    inputs.length;

  const mouseBattery = mouse?.battery ?? null;
  const mouseCharging = Boolean(mouse?.charging);
  const mouseBatteryTone = mouseCharging
    ? "good"
    : mouseBattery != null && mouseBattery <= 15
      ? "critical"
      : mouseBattery != null && mouseBattery <= 35
        ? "warn"
        : "good";

  const mouseTitle = shortMouseName(
    mouse?.name || detectedMice[0]?.name || "No mouse connected",
  );
  const mouseSubtitle = mouse
    ? [details?.vendor, details?.transport, details?.mode]
        .filter(Boolean)
        .join(" · ") || "Connected over HID"
    : detectedMice.length > 0
      ? `${detectedMice[0].vendor} · ${detectedMice[0].transport}`
      : "Logitech and Razer · USB or wireless";

  // Derive interactive pin controls for <MousePinMap />
  const pinControls: MousePinControl[] = (() => {
    const reported = (details?.controls ?? []).filter(
      (c) => c.divertable && !c.isPrimaryClick,
    );
    const base =
      reported.length > 0
        ? reported
        : defaultMouseControls(
            mouse?.name || detectedMice[0]?.name,
            details?.vendor || detectedMice[0]?.vendor,
          );
    const seen = new Set(base.map((c) => c.cid));
    const extras: MousePinControl[] = mouseBindings
      .filter((b) => !seen.has(b.cid))
      .map((b) => ({
        cid: b.cid,
        name: b.name,
        divertable: true,
        isPrimaryClick: false,
      }));
    return [...base, ...extras];
  })();

  const deckKeyIndices = Array.from(
    { length: deckModel.keyCount },
    (_, i) => i,
  );
  const configuredKeys = deckKeyIndices.filter(
    (i) => activePage.keys[i] && !empty(activePage.keys[i]),
  ).length;

  const safeSelectedKeyIndex =
    selection.kind === "deckKey"
      ? clamp(selection.index, 0, Math.max(0, activePage.keys.length - 1))
      : 0;
  const selectedKeyFace = activePage.keys[safeSelectedKeyIndex];

  const catalogTotal = runtime?.catalogCounts
    ? runtime.catalogCounts.razer +
      runtime.catalogCounts.mirajazz +
      runtime.catalogCounts.ulanzi +
      runtime.catalogCounts.macropads
    : 64;

  const daemonVersion = runtime
    ? runtime.daemonVersion.startsWith("v")
      ? runtime.daemonVersion
      : `v${runtime.daemonVersion}`
    : null;

  const lightLit = Boolean(light?.on);
  const lightAccent = kelvinColor(lightKelvin);
  const brightnessPct = ((lightBrightness - 5) / 95) * 100;
  const kelvinPct = ((lightKelvin - 2900) / (7000 - 2900)) * 100;

  return (
    <main className="deviceWorkspace dhWorkspace">
      <div className="workspace wsCanvasWrap">
        {/* Top Bar: Title + Inline Desk Profiles + Customize + Advanced Layer */}
        <nav className="row msNav dhNav">
          <div className="msTitleGroup">
            <h1>Desk</h1>
            <span className="msSubPill">
              {connectedCount > 0
                ? `${connectedCount} active`
                : "Peripheral hub"}
            </span>
          </div>

          <div
            className="dhHeaderProfiles"
            role="group"
            aria-label="Desk profiles"
          >
            {deskProfiles.map((profile) => {
              const isActive = activeDeskProfile === profile.id;
              return (
                <button
                  key={profile.id}
                  type="button"
                  data-desk-profile={profile.id}
                  aria-pressed={isActive}
                  title={
                    profileBadges(profile, pages).join(" · ") || profile.name
                  }
                  className={
                    "dhHeaderProfilePill" + (isActive ? " active" : "")
                  }
                  onClick={() => onApplyDeskProfile(profile)}
                >
                  <i className="dhProfileDot" aria-hidden />
                  <span>{profile.name}</span>
                </button>
              );
            })}
            <button
              type="button"
              className={"dhCustomizeBtn" + (customizing ? " active" : "")}
              aria-expanded={customizing}
              onClick={() => {
                setCustomizing((open) => !open);
                setDraft(null);
                setDraftError("");
              }}
            >
              <SlidersHorizontal size={12} />
              {customizing ? "Done" : "Customize"}
            </button>
          </div>

          <div className="spacer" />

          <button
            type="button"
            className={"dhAdvToggle" + (advanced ? " active" : "")}
            aria-pressed={advanced}
            data-advanced-toggle
            onClick={() => setAdvanced((v) => !v)}
          >
            <Layers size={12} />
            Advanced Layer
          </button>
        </nav>

        <div className="wsScroll dhScroll">
          {(feedback.mouse.error || feedback.light.error) && (
            <div role="alert" className="wsAlert dhAlertDismiss">
              <span>{feedback.mouse.error || feedback.light.error}</span>
              <button
                type="button"
                className="dhAlertClose"
                aria-label="Dismiss alert"
                onClick={() => clearError()}
              >
                <X size={13} />
              </button>
            </div>
          )}

          {/* Collapsible Desk Profile Editor (Second Layer) */}
          {customizing && (
            <section
              className="dhProfileEditor"
              aria-label="Manage Desk Profiles"
            >
              <div className="dhEditorTop">
                <div className="dhEditorHeadCopy">
                  <strong>Manage Desk Profiles</strong>
                  <small>
                    Coordinate Control Pad page, mouse profile / DPI, Key Light
                    and optional app auto-switch in one click.
                  </small>
                </div>
                <div className="dhEditorActions">
                  <button
                    type="button"
                    className="soft"
                    onClick={() => {
                      onSaveDeskProfiles(defaultDeskProfiles(pages));
                      setDraft(null);
                      setDraftError("");
                    }}
                  >
                    <RotateCcw size={13} />
                    Reset defaults
                  </button>
                  <button
                    type="button"
                    className="primary"
                    disabled={deskProfiles.length >= 16}
                    onClick={startNewProfile}
                  >
                    <Plus size={13} />
                    New profile
                  </button>
                </div>
              </div>

              {onToggleFollowApps && (
                <label className="dhFollowToggle">
                  <input
                    type="checkbox"
                    checked={Boolean(followApps)}
                    onChange={(e) => onToggleFollowApps(e.target.checked)}
                  />
                  <span>
                    Auto-switch Desk Profile when a matching <code>.exe</code>{" "}
                    is focused
                  </span>
                </label>
              )}

              <div className="dhEditorList">
                {deskProfiles.map((profile) => (
                  <div
                    key={profile.id}
                    className={
                      "dhEditorRow" +
                      (draft?.id === profile.id ? " editing" : "")
                    }
                  >
                    <div className="dhEditorRowInfo">
                      <strong>{profile.name}</strong>
                      <small>
                        {profileBadges(profile, pages).join(" · ") ||
                          "No hardware overrides"}
                      </small>
                    </div>
                    <div className="dhEditorRowBtns">
                      <button
                        type="button"
                        className="soft"
                        aria-label={`Edit ${profile.name}`}
                        onClick={() => startEditProfile(profile)}
                      >
                        <Pencil size={13} />
                        Edit
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${profile.name}`}
                        disabled={deskProfiles.length <= 1}
                        onClick={() => deleteProfile(profile.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {draft && (
                <form className="dhProfileForm" onSubmit={submitDraft}>
                  <div className="dhFormGrid">
                    <label>
                      Profile name
                      <input
                        required
                        maxLength={28}
                        placeholder="Streaming"
                        value={draft.name}
                        onChange={(e) =>
                          setDraft({ ...draft, name: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Control pad page
                      <select
                        value={draft.pageId}
                        onChange={(e) =>
                          setDraft({ ...draft, pageId: e.target.value })
                        }
                      >
                        <option value="">Unchanged</option>
                        {pages.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Mouse onboard profile
                      <select
                        value={draft.mouseProfile}
                        onChange={(e) =>
                          setDraft({ ...draft, mouseProfile: e.target.value })
                        }
                      >
                        <option value="">Unchanged</option>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>
                            Profile P{n}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Mouse DPI
                      <input
                        type="number"
                        min={100}
                        max={35000}
                        step={50}
                        placeholder="Unchanged"
                        value={draft.mouseDpi}
                        onChange={(e) =>
                          setDraft({ ...draft, mouseDpi: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Key Light
                      <select
                        value={draft.lightMode}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            lightMode: e.target
                              .value as ProfileDraft["lightMode"],
                          })
                        }
                      >
                        <option value="unchanged">Unchanged</option>
                        <option value="on">Turn on</option>
                        <option value="off">Turn off</option>
                      </select>
                    </label>
                    <label>
                      Auto-switch app (.exe)
                      <input
                        placeholder="Valorant.exe"
                        spellCheck={false}
                        value={draft.app}
                        onChange={(e) =>
                          setDraft({ ...draft, app: e.target.value })
                        }
                      />
                    </label>
                    {draft.lightMode === "on" && (
                      <>
                        <label>
                          Brightness (%)
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={draft.lightBrightness}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                lightBrightness: e.target.value,
                              })
                            }
                          />
                        </label>
                        <label>
                          Temperature (K)
                          <input
                            type="number"
                            min={2900}
                            max={7000}
                            step={100}
                            value={draft.lightKelvin}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                lightKelvin: e.target.value,
                              })
                            }
                          />
                        </label>
                      </>
                    )}
                  </div>
                  {draftError && (
                    <small className="error" role="alert">
                      {draftError}
                    </small>
                  )}
                  <div className="dhFormFoot">
                    <button
                      type="button"
                      className="soft"
                      onClick={() => {
                        setDraft(null);
                        setDraftError("");
                      }}
                    >
                      <X size={13} />
                      Cancel
                    </button>
                    <button type="submit" className="primary">
                      <Check size={13} />
                      {draft.id ? "Save profile" : "Add profile"}
                    </button>
                  </div>
                </form>
              )}
            </section>
          )}

          {/* Top Strip: Elgato Key Light Live Bar (shown only when connected) */}
          {light && (
          <section
            className={"dhCard dhLightBar" + (lightLit ? " lit" : "")}
            aria-label="Elgato Key Light"
          >
            <div className="dhLightBarLeft">
              <span
                className={"dhLightOrb" + (lightLit ? " on" : "")}
                style={
                  lightLit
                    ? {
                        background: lightAccent,
                        boxShadow: `0 0 14px ${lightAccent}`,
                      }
                    : undefined
                }
                aria-hidden
              >
                <Lightbulb size={15} />
              </span>
              <div className="dhLightBarTitle">
                <div className="dhLightBarRow">
                  <strong>Elgato Key Light</strong>
                  {light ? (
                    <span className="dhLightReadout">
                      <i
                        className="dhKelvinDot"
                        style={{ background: lightAccent }}
                        aria-hidden
                      />
                      <span>{lightKelvin} K</span>
                      <span className="dhReadoutSep" aria-hidden>
                        ·
                      </span>
                      <span>{lightBrightness}%</span>
                    </span>
                  ) : (
                    <span className="dhStatePill">
                      <i aria-hidden />
                      Offline
                    </span>
                  )}
                </div>
                <small>
                  {light
                    ? `${lightLit ? "On" : "Standby"} · ${kelvinTag(lightKelvin)}`
                    : "Local Wi-Fi lighting bar"}
                </small>
              </div>
            </div>

            {light ? (
              <div className="dhLightBarSliders">
                <label className="dhLightSliderField">
                  <span className="msMicroLabel">
                    <Sun size={11} />
                    BRIGHT
                  </span>
                  <input
                    aria-label="Key Light brightness"
                    className="msRange dhCompactRange"
                    type="range"
                    min={5}
                    max={100}
                    step={1}
                    value={lightBrightness}
                    style={
                      {
                        "--progress": `${clamp(brightnessPct, 0, 100)}%`,
                        "--track-fill": kelvinTrackFill(lightKelvin, lightLit),
                      } as CSSProperties
                    }
                    onChange={(e) => commitBrightness(Number(e.target.value))}
                    onPointerUp={() => commitBrightness(lightBrightness, true)}
                  />
                  <output className="dhSliderReadout">{lightBrightness}%</output>
                </label>

                <label className="dhLightSliderField">
                  <span className="msMicroLabel">
                    <Thermometer size={11} />
                    TEMP
                  </span>
                  <input
                    aria-label="Key Light temperature"
                    className="msRange dhCompactRange dhKelvinRange"
                    type="range"
                    min={2900}
                    max={7000}
                    step={100}
                    value={lightKelvin}
                    style={
                      {
                        "--progress": `${clamp(kelvinPct, 0, 100)}%`,
                      } as CSSProperties
                    }
                    onChange={(e) => commitKelvin(Number(e.target.value))}
                    onPointerUp={() => commitKelvin(lightKelvin, true)}
                  />
                  <output className="dhSliderReadout">{lightKelvin} K</output>
                </label>
              </div>
            ) : (
              <div className="dhLightBarOfflineCopy">
                Connect over local Wi-Fi for live brightness &amp; Kelvin
                control.
              </div>
            )}

            <div className="dhLightBarActions">
              {light ? (
                <button
                  type="button"
                  className={"dhPowerBtn" + (lightLit ? " on" : "")}
                  disabled={feedback.light.pending}
                  onClick={() => request("light", "apply", "toggle")}
                >
                  <Power size={13} />
                  {lightLit ? "On" : "Off"}
                </button>
              ) : (
                <button
                  type="button"
                  className="primary dhConnectLightBtn"
                  disabled={feedback.light.pending}
                  onClick={() => request("light", "connect")}
                >
                  <Lightbulb size={13} />
                  {feedback.light.pending ? "Connecting…" : "Connect Light"}
                </button>
              )}
              <button
                type="button"
                className="dhJumpBtn"
                onClick={() => onOpenWorkspace("lights")}
              >
                Lights Studio
                <ArrowRight size={13} />
              </button>
            </div>
          </section>
          )}

          {/* Main 2-Column Spatial Hardware Workbench */}
          <div className="dhWorkbench">
            {/* LEFT COLUMN: Control Surface (Interactive 5x3 Deck) + Keyboards & Bluetooth */}
            <div className="dhColLeft">
              <section
                className="dhCard dhDeckCard"
                aria-label="Control Surface"
              >
                <div className="dhCardHead">
                  <div className="dhCardTitleWrap">
                    <span className="msMicroLabel">CONTROL SURFACE</span>
                    <h2>{primaryDeckName}</h2>
                  </div>
                  <div className="dhHeadActions">
                    <span
                      className={
                        "dhStatePill" + (hasPhysicalDeck ? " live" : "")
                      }
                    >
                      <i aria-hidden />
                      {hasPhysicalDeck ? "Live" : "Simulator"}
                    </span>
                    <button
                      type="button"
                      className="dhJumpBtn"
                      onClick={() => onOpenWorkspace("deck")}
                    >
                      Full Editor
                      <ArrowRight size={13} />
                    </button>
                  </div>
                </div>

                {/* Inline Page Switcher Pills */}
                <div
                  className="dhPagePills"
                  role="group"
                  aria-label="Control pad pages"
                >
                  {pages.map((p) => {
                    const isCurrent = p.id === activePage.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        data-desk-page={p.id}
                        aria-pressed={isCurrent}
                        className={"dhPagePill" + (isCurrent ? " active" : "")}
                        onClick={() => onSelectPage(p.id)}
                      >
                        {p.name}
                      </button>
                    );
                  })}
                </div>

                {/* Tactile Interactive 5x3 Key Grid */}
                <div
                  className="dhDeckGrid"
                  style={{
                    gridTemplateColumns: `repeat(${deckModel.columns}, minmax(0, 1fr))`,
                  }}
                  role="grid"
                  aria-label={`${primaryDeckName} keys`}
                >
                  {deckKeyIndices.map((i) => {
                    const keyFace = activePage.keys[i];
                    if (!keyFace) return null;
                    const filled = !empty(keyFace);
                    const isSelected =
                      selection.kind === "deckKey" && selection.index === i;
                    return (
                      <button
                        key={i}
                        type="button"
                        data-desk-key={i}
                        aria-pressed={isSelected}
                        aria-label={`Key ${i + 1}${keyFace.label ? ` ${keyFace.label}` : ""}`}
                        className={
                          "dhDeckKey" +
                          (filled ? " filled" : "") +
                          (isSelected ? " selected" : "")
                        }
                        style={
                          filled
                            ? ({
                                "--key-accent": keyFace.color,
                              } as CSSProperties)
                            : undefined
                        }
                        onClick={() =>
                          setSelection({ kind: "deckKey", index: i })
                        }
                      >
                        <span className="dhDeckKeyAccent" aria-hidden />
                        <span className="dhDeckKeyIcon" aria-hidden>
                          {filled ? (
                            <Glyph name={keyFace.icon} size={17} />
                          ) : (
                            <span className="dhDeckKeyNum">{i + 1}</span>
                          )}
                        </span>
                        <span className="dhDeckKeyLabel">
                          {keyFace.label || (filled ? "Key" : "")}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="dhDeckFoot">
                  <span className="dhCardSub">
                    {configuredKeys} of {deckModel.keyCount} assigned · Click
                    any key to inspect
                  </span>
                  <span className="msMicroLabel">
                    {deckModel.columns}×{deckModel.rows}
                  </span>
                </div>
              </section>

              {/* Keyboards & Bluetooth Power Card (shown only when inputs detected) */}
              {inputs.length > 0 && (
              <section
                className="dhCard dhInputsCard"
                aria-label="Keyboards and Bluetooth Power"
              >
                <div className="dhCardHead">
                  <div className="dhCardTitleWrap">
                    <span className="msMicroLabel">INPUTS &amp; POWER</span>
                    <h2>Keyboards &amp; Bluetooth</h2>
                  </div>
                  <span className="dhStatePill">
                    {inputs.length} detected
                  </span>
                </div>

                <InputLedger inputs={inputs} />
              </section>
              )}
            </div>

            {/* RIGHT COLUMN: Mouse Hardware Blueprint + Live Inline Controls */}
            <div className="dhColRight">
              <section className="dhCard dhMouseCard" aria-label="Mouse">
                <div className="dhCardHead">
                  <div className="dhCardTitleWrap">
                    <span className="msMicroLabel">
                      {detectedMice.length > 1
                        ? `MICE · ${detectedMice.length} DETECTED`
                        : "MOUSE HARDWARE"}
                    </span>
                    <h2>{mouseTitle}</h2>
                    <span className="dhCardSub">{mouseSubtitle}</span>
                  </div>
                  <div className="dhHeadActions">
                    <span
                      className={
                        "dhStatePill" +
                        (mouse
                          ? " live"
                          : detectedMice.length > 0
                            ? " ready"
                            : "")
                      }
                    >
                      <i aria-hidden />
                      {mouse
                        ? "Live"
                        : detectedMice.length > 0
                          ? "Detected"
                          : "Standby"}
                    </span>
                    <button
                      type="button"
                      className="dhJumpBtn"
                      onClick={() => onOpenWorkspace("mouse")}
                    >
                      Mouse Studio
                      <ArrowRight size={13} />
                    </button>
                  </div>
                </div>

                {/* Multi-Mouse Switcher Pills */}
                {detectedMice.length > 1 && (
                  <div
                    className="dhSwitcher"
                    role="group"
                    aria-label="Switch active mouse"
                  >
                    <div className="msSegmentGroup">
                      {detectedMice.map((item) => {
                        const isCurrent =
                          activeMouseId === item.id ||
                          (!activeMouseId && mouse?.name === item.name);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            data-desk-mouse={item.id}
                            aria-pressed={isCurrent}
                            className={"msSegBtn" + (isCurrent ? " active" : "")}
                            disabled={feedback.mouse.pending || isCurrent}
                            onClick={() =>
                              request("mouse", "connect", item.id)
                            }
                          >
                            {shortMouseName(item.name)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {mouse ? (
                  <>
                    {/* Compact 3-Stat Telemetry Strip */}
                    <div className="dhMouseStats">
                      <div className={"dhStat " + mouseBatteryTone}>
                        <span className="msMicroLabel">
                          {mouseCharging ? (
                            <BatteryCharging size={11} />
                          ) : mouseBatteryTone === "critical" ? (
                            <BatteryWarning size={11} />
                          ) : (
                            <Battery size={11} />
                          )}
                          BATTERY
                        </span>
                        <div className="dhStatVal">
                          {mouseBattery == null ? "—" : `${mouseBattery}%`}
                        </div>
                        {mouseBattery != null && (
                          <div className="dhBar" aria-hidden>
                            <i
                              style={{
                                width: `${clamp(mouseBattery, 0, 100)}%`,
                              }}
                            />
                          </div>
                        )}
                      </div>

                      <div className="dhStat">
                        <span className="msMicroLabel">VARIABLE DPI</span>
                        <div className="dhStatVal">
                          {mouse.dpi == null
                            ? "—"
                            : mouse.dpi.toLocaleString()}
                          {mouse.dpi != null && (
                            <span className="msUnit">DPI</span>
                          )}
                        </div>
                        <span className="dhMetricMeta">
                          {dpiMin}–{dpiMax.toLocaleString()} range
                        </span>
                      </div>

                      <div className="dhStat">
                        <span className="msMicroLabel">POLLING</span>
                        <div className="dhStatVal">
                          {details?.reportRateHz ?? "—"}
                          {details?.reportRateHz != null && (
                            <span className="msUnit">Hz</span>
                          )}
                        </div>
                        <span className="dhMetricMeta">
                          {details?.reportRateHz
                            ? `${(1000 / details.reportRateHz).toFixed(details.reportRateHz > 1000 ? 2 : 1)} ms`
                            : details?.transport || "HID"}
                        </span>
                      </div>
                    </div>

                    {/* Interactive Tactile Mouse Button Mapper */}
                    <div className="dhPinMapWrap">
                      <MousePinMap
                        model={mouse.name ?? detectedMice[0]?.name}
                        vendor={details?.vendor ?? detectedMice[0]?.vendor}
                        connected
                        charging={mouseCharging}
                        activeDpi={mouse.dpi ?? null}
                        controls={pinControls}
                        bindings={mouseBindings}
                        onboardProfile={activeOnboardProfile}
                        selectedCid={selectedPinCid}
                        pressedCid={activeMouseCid}
                        pages={pages}
                        targets={targets}
                        onSelectCid={(ctrl) =>
                          setSelection({ kind: "mousePin", control: ctrl })
                        }
                      />
                    </div>

                    {/* Compact Inline Footer Controls: Variable DPI + Polling + LIGHTSYNC RGB */}
                    <div className="dhInlineControls">
                      {mouse.canSetDpi && (
                        <div className="dhDpiInline">
                          <span className="msMicroLabel">LIVE DPI</span>
                          <input
                            aria-label="Live mouse DPI slider"
                            className="msRange dhCompactRange"
                            type="range"
                            min={dpiMin}
                            max={dpiMax}
                            step={dpiStep}
                            value={liveDpiSliderVal}
                            style={
                              {
                                "--progress": `${clamp(liveDpiProgress, 0, 100)}%`,
                              } as CSSProperties
                            }
                            onChange={(e) => setLiveDpiText(e.target.value)}
                          />
                          <input
                            aria-label="Live mouse DPI"
                            className="dhDpiNumInput"
                            type="number"
                            min={dpiMin}
                            max={dpiMax}
                            step={dpiStep}
                            value={liveDpiText}
                            onChange={(e) => setLiveDpiText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                applyLiveDpi();
                              }
                            }}
                          />
                          <button
                            type="button"
                            className={
                              Number(liveDpiText) !== mouse.dpi && liveDpiValid
                                ? "primary dhDpiApplyBtn"
                                : "soft dhDpiApplyBtn"
                            }
                            disabled={feedback.mouse.pending || !liveDpiValid}
                            onClick={applyLiveDpi}
                          >
                            Apply
                          </button>
                        </div>
                      )}

                      {((details?.canSetPollingRate &&
                        details.supportedReportRates.length > 1) ||
                        (details?.rgb?.supported && !isOnboardLocked)) && (
                        <div className="dhSubControlRow">
                          {details?.canSetPollingRate &&
                            details.supportedReportRates.length > 1 && (
                              <div className="dhSubControlGroup">
                                <span className="msMicroLabel">POLLING</span>
                                <div
                                  className="msSegmentGroup msCompactSeg"
                                  role="group"
                                  aria-label="Mouse polling rate"
                                >
                                  {details.supportedReportRates.map((hz) => {
                                    const active = details.reportRateHz === hz;
                                    return (
                                      <button
                                        key={hz}
                                        type="button"
                                        aria-pressed={active}
                                        className={
                                          "msSegBtn" +
                                          (active ? " active" : "")
                                        }
                                        disabled={
                                          feedback.mouse.pending || active
                                        }
                                        onClick={() =>
                                          request(
                                            "mouse",
                                            "polling",
                                            String(hz),
                                          )
                                        }
                                      >
                                        {hz} Hz
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                          {details?.rgb?.supported && !isOnboardLocked && (
                            <div className="dhSubControlGroup">
                              <span className="msMicroLabel">
                                <Sparkles size={11} />
                                LIGHTSYNC
                              </span>
                              <div
                                className="msSegmentGroup msCompactSeg"
                                role="group"
                                aria-label="LIGHTSYNC RGB effect"
                              >
                                {RGB_EFFECT_OPTIONS.map((opt) => {
                                  const active =
                                    details.rgb?.effect === opt.value;
                                  return (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      aria-pressed={active}
                                      className={
                                        "msSegBtn" + (active ? " active" : "")
                                      }
                                      disabled={
                                        feedback.mouse.pending || active
                                      }
                                      onClick={() =>
                                        request(
                                          "mouse",
                                          "rgb",
                                          JSON.stringify({
                                            effect: opt.value,
                                            color:
                                              details.rgb?.color || "#ff5b24",
                                            brightness:
                                              details.rgb?.brightness ?? 80,
                                            speedMs:
                                              details.rgb?.speedMs ?? 3000,
                                          }),
                                        )
                                      }
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="dhMouseOffline">
                    <MouseSilhouette
                      connected={false}
                      activeDpi={null}
                      charging={false}
                      vendor={detectedMice[0]?.vendor}
                      model={detectedMice[0]?.name}
                    />
                    <div className="dhConnectStrip">
                      <span className="dhCardSub">
                        {detectedMice.length > 0
                          ? "Ready to read live battery, variable DPI, polling & pin bindings."
                          : "Connect a Logitech or Razer mouse directly over user-mode HID."}
                      </span>
                      <button
                        type="button"
                        className="primary"
                        disabled={feedback.mouse.pending}
                        onClick={() =>
                          request("mouse", "connect", detectedMice[0]?.id ?? "")
                        }
                      >
                        <Mouse size={14} />
                        {feedback.mouse.pending
                          ? "Connecting…"
                          : "Connect mouse"}
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>
      </div>

      {/* RIGHT PANEL: ONE SHARED UNIFIED INSPECTOR */}
      <aside className="wsAside dhUnifiedAside" aria-label="Unified Inspector">
        {selection.kind === "mousePin" ? (
          <>
            <div className="inspectHeader row">
              <div className="mini dhPinInspectorBadge" aria-hidden>
                <Mouse size={18} color="#ffffff" />
              </div>
              <div className="title">
                <small>
                  {mouseTitle.toUpperCase()} · BUTTON
                  {advanced && (
                    <span className="dhCidInline">
                      {" "}
                      {formatCid(selection.control.cid)}
                    </span>
                  )}
                </small>
                <h2>{selection.control.name}</h2>
              </div>
            </div>

            <div className="wsAsideScroll">
              <section className="msAsideBlock">
                <div className="msAsideHead">
                  <span className="msMicroLabel">BUTTON ACTION</span>
                  {activeMouseCid === selection.control.cid && (
                    <span className="msLivePressPill" role="status">
                      <i className="msLiveDot" />
                      Held live
                    </span>
                  )}
                </div>

                <div
                  className="dhInspectorMode"
                  role="group"
                  aria-label="Mouse button action mode"
                >
                  <button
                    type="button"
                    aria-pressed={pinMode === "native"}
                    className={
                      "dhInspectorModeBtn" +
                      (pinMode === "native" ? " active" : "")
                    }
                    onClick={() => setPinMode("native")}
                  >
                    Default
                  </button>
                  <button
                    type="button"
                    aria-pressed={pinMode === "holdDpi"}
                    className={
                      "dhInspectorModeBtn" +
                      (pinMode === "holdDpi" ? " active" : "")
                    }
                    onClick={() => setPinMode("holdDpi")}
                  >
                    Hold to Slow
                  </button>
                  <button
                    type="button"
                    aria-pressed={pinMode === "steps"}
                    className={
                      "dhInspectorModeBtn" +
                      (pinMode === "steps" ? " active" : "")
                    }
                    onClick={() => setPinMode("steps")}
                  >
                    Custom Action
                  </button>
                </div>

                {pinMode === "native" && (
                  <p className="msCaption">
                    Hardware default:{" "}
                    <strong>
                      {resolveHardwareAction(
                        selection.control,
                        activeOnboardProfile,
                        mouse?.name ?? detectedMice[0]?.name,
                        details?.vendor ?? detectedMice[0]?.vendor,
                      )}
                    </strong>
                    . Runs directly on the mouse.
                  </p>
                )}

                {pinMode !== "native" && isOnboardLocked && (
                  <p className="msCaption">
                    Saving switches your mouse to Host Mode so this button
                    triggers live.
                  </p>
                )}

                {pinMode === "holdDpi" && (
                  <div className="dhHoldDpiPanel">
                    <div className="msAsideHead">
                      <span className="msMicroLabel">
                        VARIABLE DPI WHILE HELD
                      </span>
                      <span className="msMicroRight">
                        {dpiMin}–{dpiMax.toLocaleString()}
                      </span>
                    </div>
                    <div className="msSliderLine">
                      <input
                        aria-label="Hold-to-DPI slider"
                        className="msRange"
                        type="range"
                        min={dpiMin}
                        max={dpiMax}
                        step={dpiStep}
                        value={pinHoldSliderVal}
                        style={
                          {
                            "--progress": `${clamp(pinHoldProgress, 0, 100)}%`,
                          } as CSSProperties
                        }
                        onChange={(e) => setPinHoldDpiText(e.target.value)}
                      />
                      <div className="msHoldDpiField">
                        <input
                          aria-label="Hold-to-DPI value"
                          className="msDpiBox"
                          type="number"
                          min={dpiMin}
                          max={dpiMax}
                          step={dpiStep}
                          value={pinHoldDpiText}
                          onChange={(e) => setPinHoldDpiText(e.target.value)}
                        />
                        <span className="msUnit">DPI</span>
                      </div>
                    </div>
                    {!pinHoldDpiValid && (
                      <small className="error" role="alert">
                        Enter a DPI between {dpiMin} and{" "}
                        {dpiMax.toLocaleString()}.
                      </small>
                    )}
                    <p className="msCaption">
                      Temporarily drops or raises sensor sensitivity while held,
                      then restores your active DPI on release.
                    </p>
                  </div>
                )}

                {pinMode === "steps" && (
                  <div className="dhInspectorSteps">
                    <StepListEditor
                      targets={targets}
                      list={pinSteps}
                      pages={pages}
                      set={setPinSteps}
                    />
                  </div>
                )}

                <div className="dhSaveRow">
                  <button
                    type="button"
                    className="primary fullBtn"
                    disabled={
                      !canSavePin ||
                      (pinMode === "native" && !selectedPinExisting)
                    }
                    onClick={() => savePinBinding(selection.control)}
                  >
                    <Check size={14} />
                    {pinMode === "native"
                      ? selectedPinExisting
                        ? "Restore default"
                        : "Hardware default active"
                      : isOnboardLocked
                        ? "Enable Host Mode & Save"
                        : "Save binding"}
                  </button>
                  {pinSavedFlash && (
                    <span className="dhSavedTag" role="status">
                      Saved
                    </span>
                  )}
                </div>
              </section>

              {advanced && (
                <AdvancedInspectorSection
                  activePage={activePage}
                  catalogTotal={catalogTotal}
                  daemonVersion={daemonVersion}
                  runtime={runtime}
                  reloaded={reloaded}
                  onReloadCatalogs={
                    onReloadCatalogs
                      ? () => {
                          onReloadCatalogs();
                          setReloaded(true);
                          window.setTimeout(() => setReloaded(false), 1600);
                        }
                      : undefined
                  }
                  onRollbackOverlay={onRollbackOverlay}
                  onOpenControllers={onOpenControllers}
                  onOpenDevices={onOpenDevices}
                  onOpenLights={!light ? () => onOpenWorkspace("lights") : undefined}
                />
              )}
            </div>
          </>
        ) : (
          <>
            <div className="inspectHeader row">
              <div
                className="mini dhKeyInspectorBadge"
                style={{
                  background: selectedKeyFace.color,
                  color: ink(selectedKeyFace.color),
                }}
                aria-hidden
              >
                {selectedKeyFace.icon === "none" && selectedKeyFace.widget ? (
                  <Activity size={18} />
                ) : (
                  <Glyph name={selectedKeyFace.icon} size={18} />
                )}
              </div>
              <div className="title">
                <small>CONTROL PAD · KEY {safeSelectedKeyIndex + 1}</small>
                <h2>
                  {selectedKeyFace.label || `Key ${safeSelectedKeyIndex + 1}`}
                </h2>
              </div>
            </div>

            <div className="wsAsideScroll">
              <section className="msAsideBlock">
                <div className="msAsideHead">
                  <span className="msMicroLabel">KEY LABEL</span>
                  <button
                    type="button"
                    className="dhInlineLink"
                    onClick={() => onOpenWorkspace("deck")}
                  >
                    Open Control Pad
                    <ArrowRight size={12} />
                  </button>
                </div>
                <input
                  aria-label="Desk key label"
                  maxLength={18}
                  placeholder={`Key ${safeSelectedKeyIndex + 1}`}
                  value={selectedKeyFace.label}
                  onChange={(e) =>
                    onUpdateKey(safeSelectedKeyIndex, { label: e.target.value })
                  }
                />
              </section>

              <section className="msAsideBlock">
                <WidgetPicker
                  face={selectedKeyFace}
                  update={(patch) => onUpdateKey(safeSelectedKeyIndex, patch)}
                />
              </section>

              <section className="msAsideBlock">
                <div className="msAsideHead">
                  <h3>
                    <Grid2X2 size={14} />
                    Press Actions
                  </h3>
                  <span className="msMicroRight">
                    {selectedKeyFace.steps.length === 0
                      ? selectedKeyFace.widget
                        ? "Display only"
                        : "Empty"
                      : `${selectedKeyFace.steps.length} ${selectedKeyFace.steps.length === 1 ? "step" : "steps"}`}
                  </span>
                </div>
                <div className="dhInspectorSteps">
                  <StepListEditor
                    targets={targets}
                    list={selectedKeyFace.steps}
                    pages={pages}
                    set={(steps) => onUpdateKey(safeSelectedKeyIndex, { steps })}
                  />
                </div>
              </section>

              {advanced && (
                <AdvancedInspectorSection
                  activePage={activePage}
                  catalogTotal={catalogTotal}
                  daemonVersion={daemonVersion}
                  runtime={runtime}
                  reloaded={reloaded}
                  onReloadCatalogs={
                    onReloadCatalogs
                      ? () => {
                          onReloadCatalogs();
                          setReloaded(true);
                          window.setTimeout(() => setReloaded(false), 1600);
                        }
                      : undefined
                  }
                  onRollbackOverlay={onRollbackOverlay}
                  onOpenControllers={onOpenControllers}
                  onOpenDevices={onOpenDevices}
                  onOpenLights={!light ? () => onOpenWorkspace("lights") : undefined}
                />
              )}
            </div>
          </>
        )}
      </aside>
    </main>
  );
}

function AdvancedInspectorSection({
  activePage,
  catalogTotal,
  daemonVersion,
  runtime,
  reloaded,
  onReloadCatalogs,
  onRollbackOverlay,
  onOpenControllers,
  onOpenDevices,
  onOpenLights,
}: {
  activePage: Page;
  catalogTotal: number;
  daemonVersion: string | null;
  runtime: RuntimeInfo | null;
  reloaded: boolean;
  onReloadCatalogs?: () => void;
  onRollbackOverlay?: () => void;
  onOpenControllers: () => void;
  onOpenDevices: () => void;
  onOpenLights?: () => void;
}) {
  return (
    <>
      <section className="msAsideBlock dhAdvancedBlock">
        <h3>System &amp; runtime</h3>
        <dl className="dhSpecLedger">
          <div className="dhSpecRow">
            <dt>Mode</dt>
            <dd>Local control</dd>
          </div>
          <div className="dhSpecRow">
            <dt>Control pad page</dt>
            <dd>{activePage.name}</dd>
          </div>
          <div className="dhSpecRow">
            <dt>Catalogs</dt>
            <dd>{catalogTotal} hardware definitions</dd>
          </div>
          {runtime && (
            <>
              <div className="dhSpecRow">
                <dt>Daemon</dt>
                <dd>decksmithd {daemonVersion}</dd>
              </div>
              <div className="dhSpecRow">
                <dt>Overlay slot</dt>
                <dd>
                  <span
                    className="dhSlotBadge"
                    data-runtime-slot={runtime.activeSlot}
                  >
                    <i aria-hidden />
                    {runtime.activeSlot}
                  </span>
                </dd>
              </div>
              <div className="dhSpecRow">
                <dt>Overlay version</dt>
                <dd>{runtime.uiVersion}</dd>
              </div>
            </>
          )}
        </dl>
        {runtime &&
          (onReloadCatalogs ||
            (runtime.activeSlot !== "bundled" && onRollbackOverlay)) && (
            <div className="dhRuntimeActions">
              {onReloadCatalogs && (
                <button
                  type="button"
                  className="soft fullBtn"
                  onClick={onReloadCatalogs}
                >
                  <RefreshCw size={14} />
                  {reloaded ? "Catalogs reloaded" : "Reload catalogs"}
                </button>
              )}
              {runtime.activeSlot !== "bundled" && onRollbackOverlay && (
                <button
                  type="button"
                  className="soft fullBtn dhRollbackBtn"
                  data-runtime-rollback
                  onClick={onRollbackOverlay}
                >
                  <RotateCcw size={14} />
                  Rollback overlay
                </button>
              )}
            </div>
          )}
      </section>

      <section className="msAsideBlock dhAdvancedBlock">
        <h3>Hardware utilities</h3>
        <div className="dhQuickList">
          <button
            type="button"
            className="dhQuickItem"
            onClick={onOpenControllers}
          >
            <Footprints size={15} />
            <span className="dhQuickCopy">
              <strong>Controllers &amp; Pedals</strong>
              <small>Foot pedals, dials &amp; mouse buttons</small>
            </span>
            <ChevronRight size={14} />
          </button>

          <button type="button" className="dhQuickItem" onClick={onOpenDevices}>
            <Plug size={15} />
            <span className="dhQuickCopy">
              <strong>Manage Devices</strong>
              <small>Live actions, MIDI &amp; hardware scan</small>
            </span>
            <ChevronRight size={14} />
          </button>

          {onOpenLights && (
            <button
              type="button"
              className="dhQuickItem"
              onClick={onOpenLights}
            >
              <Lightbulb size={15} />
              <span className="dhQuickCopy">
                <strong>Connect Wi-Fi Light</strong>
                <small>Elgato Key Light &amp; Key Light Air</small>
              </span>
              <ChevronRight size={14} />
            </button>
          )}
        </div>
      </section>
    </>
  );
}
