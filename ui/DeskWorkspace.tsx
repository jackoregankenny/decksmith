import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import {
  ArrowRight,
  Battery,
  BatteryCharging,
  BatteryWarning,
  Bluetooth,
  Check,
  ChevronRight,
  Footprints,
  Keyboard,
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
  Sun,
  Thermometer,
  Trash2,
  X,
} from "lucide-react";
import type { useAccessories } from "./Accessories";
import type { DeskPresence, RuntimeInfo } from "./bridge";
import type { DeckHardwareModel } from "./DeckHardware";
import { deskInputs } from "./DeskHome";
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
  profileAppSchema,
  type DeskProfile,
  type Face,
  type MouseBinding,
  type Page,
  type TargetMap,
} from "./model";
import { MouseSilhouette, shortMouseName } from "./MouseWorkspace";
import "./desk-workspace.css";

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
    lightMode:
      profile.light?.on === true
        ? "on"
        : profile.light?.on === false
          ? "off"
          : "unchanged",
    lightBrightness: String(profile.light?.brightness ?? 60),
    lightKelvin: String(profile.light?.kelvin ?? 4500),
    app: profile.app ?? "",
  };
}

function profileBadges(profile: DeskProfile, pages: Page[]): string[] {
  const tags: string[] = [];
  if (profile.pageId) {
    const pageName = pages.find((p) => p.id === profile.pageId)?.name;
    if (pageName) tags.push(pageName);
  }
  if (profile.mouseProfile) tags.push(`P${profile.mouseProfile}`);
  if (profile.mouseDpi) tags.push(`${profile.mouseDpi} DPI`);
  if (profile.light?.on === true) {
    tags.push(
      profile.light.brightness != null
        ? `Light ${profile.light.brightness}%`
        : "Light On",
    );
  } else if (profile.light?.on === false) {
    tags.push("Light Off");
  }
  if (profile.app) tags.push(`Auto · ${profile.app}`);
  return tags;
}

export function DeskWorkspace({
  accessories,
  desk,
  runtime,
  pages,
  activePage,
  mouseBindings,
  deskProfiles,
  activeDeskProfile,
  followApps,
  onSelectPage,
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
  pages: Page[];
  activePage: Page;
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

  // Live Variable DPI inline state
  const details = mouse?.details ?? null;
  const dpiMin = details?.dpiMin ?? 100;
  const dpiMax = details?.dpiMax ?? 25600;
  const dpiStep = Math.max(1, details?.dpiStep ?? 50);
  const dpiSliderMax = Math.min(dpiMax, 6400);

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
    dpiSliderMax,
  );
  const liveDpiProgress =
    ((liveDpiSliderVal - dpiMin) / Math.max(1, dpiSliderMax - dpiMin)) * 100;

  function applyLiveDpi(val = parsedLiveDpi) {
    if (!mouse?.canSetDpi || feedback.mouse.pending) return;
    if (val < dpiMin || val > dpiMax) return;
    request("mouse", "apply", String(val));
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
    onSaveDeskProfiles(deskProfiles.filter((p) => p.id !== id));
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
      setDraftError("App name must look like Game.exe (no folders or quotes).");
      return;
    }
    const dpiNum = draft.mouseDpi.trim() ? Number(draft.mouseDpi.trim()) : undefined;
    if (
      dpiNum !== undefined &&
      (!Number.isInteger(dpiNum) || dpiNum < 100 || dpiNum > 35000)
    ) {
      setDraftError("Mouse DPI must be a whole number from 100 to 35000.");
      return;
    }
    const id =
      draft.id ??
      (trimmedName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 24) ||
        `profile-${Date.now().toString(36)}`);
    const candidate: DeskProfile = {
      id:
        !draft.id && deskProfiles.some((p) => p.id === id)
          ? `${id.slice(0, 20)}-${Date.now().toString(36).slice(-4)}`
          : id,
      name: trimmedName.slice(0, 28),
      ...(draft.pageId ? { pageId: draft.pageId } : {}),
      ...(draft.mouseProfile ? { mouseProfile: Number(draft.mouseProfile) } : {}),
      ...(dpiNum !== undefined ? { mouseDpi: dpiNum } : {}),
      ...(draft.lightMode === "on"
        ? {
            light: {
              on: true,
              brightness: clamp(Number(draft.lightBrightness) || 60, 1, 100),
              kelvin: clamp(Number(draft.lightKelvin) || 4500, 2900, 7000),
            },
          }
        : draft.lightMode === "off"
          ? { light: { on: false } }
          : {}),
      ...(trimmedApp ? { app: trimmedApp } : {}),
    };
    const parsed = deskProfileSchema.safeParse(candidate);
    if (!parsed.success) {
      setDraftError("Check profile values and try again.");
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

  // Hardware presence
  const detectedMice = desk?.mice ?? [];
  const detectedDecks = desk?.decks ?? [];
  const detectedKeyboards = desk?.keyboards ?? [];
  const btDevices =
    bluetooth && bluetooth.length > 0 ? bluetooth : (desk?.bluetooth ?? []);
  const inputs = deskInputs(detectedKeyboards, btDevices);
  const hasPhysicalDeck = Boolean(deckConnected || detectedDecks.length > 0);
  const primaryDeckName = detectedDecks[0]?.name || deckModel.shortName;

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
    ? [details?.transport, details?.mode].filter(Boolean).join(" · ") ||
      "Connected over HID"
    : detectedMice.length > 0
      ? `${detectedMice[0].vendor} · ${detectedMice[0].transport}`
      : "Logitech and Razer · USB or wireless";

  const deckKeyIndices = Array.from(
    { length: deckModel.keyCount },
    (_, i) => i,
  );
  const configuredKeys = deckKeyIndices.filter(
    (i) => activePage.keys[i] && !empty(activePage.keys[i]),
  ).length;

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
    <main className="deviceWorkspace dhCalmRoot">
      <div className="workspace wsCanvasWrap dhCalmWrap">
        {/* Minimal Desk Header: Profiles + Subtle Advanced Toggle */}
        <nav className="row msNav dhHeader">
          <div className="msTitleGroup">
            <h1>Desk</h1>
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
              {customizing ? "Done" : "Edit"}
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
            Advanced
          </button>
        </nav>

        <div className="wsScroll dhCalmScroll">
          <div className="dhCalmContainer">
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

            {/* Collapsible Desk Profile Editor */}
            {customizing && (
              <section
                className="dhProfileEditor"
                aria-label="Manage Desk Profiles"
              >
                <div className="dhEditorTop">
                  <div className="dhEditorHeadCopy">
                    <strong>Desk Profiles</strong>
                    <small>
                      Switch Control Pad page, mouse profile / DPI, and lighting
                      in one click.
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
                      Reset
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
                      Auto-switch profile when a matching <code>.exe</code> is
                      focused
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
                            setDraft({
                              ...draft,
                              mouseProfile: e.target.value,
                            })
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

            {/* Key Light Live Strip — only shown when a light is actually connected */}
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
                    </div>
                    <small>
                      {lightLit ? "On" : "Standby"} · {kelvinTag(lightKelvin)}
                    </small>
                  </div>
                </div>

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
                          "--track-fill": kelvinTrackFill(
                            lightKelvin,
                            lightLit,
                          ),
                        } as CSSProperties
                      }
                      onChange={(e) => commitBrightness(Number(e.target.value))}
                      onPointerUp={() =>
                        commitBrightness(lightBrightness, true)
                      }
                    />
                    <output className="dhSliderReadout">
                      {lightBrightness}%
                    </output>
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

                <div className="dhLightBarActions">
                  <button
                    type="button"
                    className={"dhPowerBtn" + (lightLit ? " on" : "")}
                    disabled={feedback.light.pending}
                    onClick={() => request("light", "apply", "toggle")}
                  >
                    <Power size={13} />
                    {lightLit ? "On" : "Off"}
                  </button>
                  <button
                    type="button"
                    className="dhJumpBtn"
                    onClick={() => onOpenWorkspace("lights")}
                  >
                    Lights
                    <ArrowRight size={13} />
                  </button>
                </div>
              </section>
            )}

            {/* Calm 2-Card Hardware Glance Grid */}
            <div className="dhGlanceGrid">
              {/* Card 1: Mouse Glance */}
              <section className="dhCard dhGlanceCard" aria-label="Mouse">
                <div className="dhCardHead">
                  <div className="dhCardTitleWrap">
                    <span className="msMicroLabel">MOUSE</span>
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
                          ? "Ready"
                          : "Standby"}
                    </span>
                  </div>
                </div>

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
                            onClick={() => request("mouse", "connect", item.id)}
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
                    <div className="dhMouseGlanceBody">
                      <MouseSilhouette
                        connected
                        activeDpi={mouse.dpi ?? null}
                        charging={mouseCharging}
                        vendor={details?.vendor ?? detectedMice[0]?.vendor}
                        model={mouse.name ?? detectedMice[0]?.name}
                      />

                      <div className="dhMouseGlanceMetrics">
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

                        <div className="dhStatPair">
                          <div className="dhStat">
                            <span className="msMicroLabel">DPI</span>
                            <div className="dhStatVal">
                              {mouse.dpi == null
                                ? "—"
                                : mouse.dpi.toLocaleString()}
                            </div>
                          </div>
                          <div className="dhStat">
                            <span className="msMicroLabel">POLLING</span>
                            <div className="dhStatVal">
                              {details?.reportRateHz ?? "—"}
                              {details?.reportRateHz != null && (
                                <span className="msUnit">Hz</span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="dhGlanceMeta">
                          {mouseBindings.length > 0
                            ? `${mouseBindings.length} custom button ${mouseBindings.length === 1 ? "binding" : "bindings"}`
                            : details?.mode === "Onboard memory"
                              ? "Running from onboard flash"
                              : "Host mode ready"}
                        </div>
                      </div>
                    </div>

                    {mouse.canSetDpi && (
                      <div className="dhDpiInline">
                        <span className="msMicroLabel">DPI</span>
                        <input
                          aria-label="Live mouse DPI slider"
                          className="msRange dhCompactRange"
                          type="range"
                          min={dpiMin}
                          max={dpiSliderMax}
                          step={dpiStep}
                          value={liveDpiSliderVal}
                          style={
                            {
                              "--progress": `${clamp(liveDpiProgress, 0, 100)}%`,
                            } as CSSProperties
                          }
                          onChange={(e) => setLiveDpiText(e.target.value)}
                          onPointerUp={(e) =>
                            applyLiveDpi(Number(e.currentTarget.value))
                          }
                          onKeyUp={(e) =>
                            applyLiveDpi(Number(e.currentTarget.value))
                          }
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
                          onBlur={() => {
                            if (liveDpiValid && parsedLiveDpi !== mouse.dpi)
                              applyLiveDpi();
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && liveDpiValid) {
                              e.preventDefault();
                              applyLiveDpi();
                            }
                          }}
                        />
                      </div>
                    )}

                    <div className="dhCardFootAction">
                      <button
                        type="button"
                        className="soft fullBtn dhStudioBtn"
                        onClick={() => onOpenWorkspace("mouse")}
                      >
                        <span>Configure buttons &amp; profiles</span>
                        <ArrowRight size={14} />
                      </button>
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
                          ? "Ready to connect over direct HID."
                          : "Plug in a Logitech or Razer mouse."}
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

              {/* Card 2: Control Surface Glance */}
              <section
                className="dhCard dhGlanceCard"
                aria-label="Control Surface"
              >
                <div className="dhCardHead">
                  <div className="dhCardTitleWrap">
                    <span className="msMicroLabel">CONTROL PAD</span>
                    <h2>{primaryDeckName}</h2>
                    <span className="dhCardSub">
                      {configuredKeys} of {deckModel.keyCount} keys ·{" "}
                      {activePage.name}
                    </span>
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
                  </div>
                </div>

                {/* Page Switcher Pills */}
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

                {/* Clean Visual Key Preview (click opens Control Pad) */}
                <div
                  className="dhDeckGrid dhDeckGlance"
                  style={{
                    gridTemplateColumns: `repeat(${deckModel.columns}, minmax(0, 1fr))`,
                  }}
                  role="button"
                  tabIndex={0}
                  aria-label={`Open ${primaryDeckName} editor`}
                  onClick={() => onOpenWorkspace("deck")}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onOpenWorkspace("deck");
                    }
                  }}
                >
                  {deckKeyIndices.map((i) => {
                    const keyFace = activePage.keys[i];
                    if (!keyFace) return null;
                    const filled = !empty(keyFace);
                    return (
                      <div
                        key={i}
                        className={"dhDeckKey" + (filled ? " filled" : "")}
                        style={
                          filled
                            ? ({
                                "--key-accent": keyFace.color,
                              } as CSSProperties)
                            : undefined
                        }
                      >
                        <span className="dhDeckKeyAccent" aria-hidden />
                        <span className="dhDeckKeyIcon" aria-hidden>
                          {filled ? (
                            <Glyph name={keyFace.icon} size={16} />
                          ) : (
                            <span className="dhDeckKeyNum">{i + 1}</span>
                          )}
                        </span>
                        <span className="dhDeckKeyLabel">
                          {keyFace.label || (filled ? "Key" : "")}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="dhCardFootAction">
                  <button
                    type="button"
                    className="soft fullBtn dhStudioBtn"
                    onClick={() => onOpenWorkspace("deck")}
                  >
                    <span>Edit keys &amp; pages</span>
                    <ArrowRight size={14} />
                  </button>
                </div>
              </section>
            </div>

            {/* Quiet Compact Strip for Keyboards & Bluetooth Power (only when real devices exist) */}
            {inputs.length > 0 && (
              <section
                className="dhInputsStrip"
                aria-label="Keyboards and Bluetooth Power"
              >
                <span className="msMicroLabel">OTHER DEVICES</span>
                <div className="dhInputPills">
                  {inputs.map(({ name, keyboard, battery }, idx) => (
                    <div key={`${name}-${idx}`} className="dhInputPill">
                      {keyboard ? (
                        <Keyboard size={13} aria-hidden />
                      ) : (
                        <Bluetooth size={13} aria-hidden />
                      )}
                      <span className="dhInputPillName">{name}</span>
                      {battery != null && (
                        <span
                          className={
                            "dhInputPillPct" +
                            (battery <= 20
                              ? " critical"
                              : battery <= 35
                                ? " warn"
                                : "")
                          }
                        >
                          {battery}%
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Collapsible Power-User Second Layer (hidden by default!) */}
            {advanced && (
              <section
                className="dhCard dhAdvDrawer"
                aria-label="Advanced Layer"
              >
                <div className="dhAdvGrid">
                  <div className="dhAdvCol">
                    <h3>System &amp; runtime</h3>
                    <dl className="dhSpecLedger">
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
                            <dt>Overlay</dt>
                            <dd>
                              <span
                                className="dhSlotBadge"
                                data-runtime-slot={runtime.activeSlot}
                              >
                                <i aria-hidden />
                                {runtime.activeSlot} · {runtime.uiVersion}
                              </span>
                            </dd>
                          </div>
                        </>
                      )}
                    </dl>
                    {runtime &&
                      (onReloadCatalogs ||
                        (runtime.activeSlot !== "bundled" &&
                          onRollbackOverlay)) && (
                        <div className="dhRuntimeActions">
                          {onReloadCatalogs && (
                            <button
                              type="button"
                              className="soft"
                              onClick={() => {
                                onReloadCatalogs();
                                setReloaded(true);
                                window.setTimeout(
                                  () => setReloaded(false),
                                  1600,
                                );
                              }}
                            >
                              <RefreshCw size={13} />
                              {reloaded ? "Reloaded" : "Reload catalogs"}
                            </button>
                          )}
                          {runtime.activeSlot !== "bundled" &&
                            onRollbackOverlay && (
                              <button
                                type="button"
                                className="soft dhRollbackBtn"
                                data-runtime-rollback
                                onClick={onRollbackOverlay}
                              >
                                <RotateCcw size={13} />
                                Rollback overlay
                              </button>
                            )}
                        </div>
                      )}
                  </div>

                  <div className="dhAdvCol">
                    <h3>Utilities</h3>
                    <div className="dhQuickList">
                      <button
                        type="button"
                        className="dhQuickItem"
                        onClick={onOpenControllers}
                      >
                        <Footprints size={15} />
                        <span className="dhQuickCopy">
                          <strong>Controllers &amp; Pedals</strong>
                          <small>Foot pedals, dials &amp; chords</small>
                        </span>
                        <ChevronRight size={14} />
                      </button>

                      <button
                        type="button"
                        className="dhQuickItem"
                        onClick={onOpenDevices}
                      >
                        <Plug size={15} />
                        <span className="dhQuickCopy">
                          <strong>Manage Devices</strong>
                          <small>Live actions, MIDI &amp; hardware scan</small>
                        </span>
                        <ChevronRight size={14} />
                      </button>

                      {!light && (
                        <button
                          type="button"
                          className="dhQuickItem"
                          onClick={() => onOpenWorkspace("lights")}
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
                  </div>
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
