import { useState } from "react";
import {
  ArrowRight,
  Battery,
  BatteryCharging,
  BatteryWarning,
  Check,
  ChevronRight,
  Footprints,
  Grid2X2,
  Lightbulb,
  LayoutGrid,
  Mouse,
  Pencil,
  Plug,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import type { useAccessories } from "./Accessories";
import type { DeskPresence, RuntimeInfo } from "./bridge";
import type { DeckHardwareModel } from "./DeckHardware";
import {
  defaultDeskProfiles,
  deskProfileSchema,
  empty,
  profileAppSchema,
  type DeskProfile,
  type Page,
} from "./model";
import { InputLedger, deskInputs } from "./DeskHome";
import { Glyph } from "./icons";
import { MouseSilhouette, shortMouseName } from "./MouseWorkspace";
import {
  KeyLightPanel,
  kelvinTag,
  kelvinColor,
  kelvinTrackFill,
} from "./LightsWorkspace";
import "./desk-workspace.css";

const QUICK_DPI_STEPS = [800, 1600, 2400] as const;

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
  deskProfiles,
  activeDeskProfile,
  followApps,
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
  deskProfiles: DeskProfile[];
  activeDeskProfile?: string;
  followApps?: boolean;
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
  const [reloaded, setReloaded] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [draftError, setDraftError] = useState<string>("");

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

  function submitDraft(e: React.FormEvent) {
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
    const light =
      draft.lightMode === "unchanged"
        ? undefined
        : draft.lightMode === "off"
          ? { on: false }
          : {
              on: true,
              brightness: Math.max(
                1,
                Math.min(100, Math.round(Number(draft.lightBrightness) || 60)),
              ),
              kelvin: Math.max(
                2900,
                Math.min(7000, Math.round(Number(draft.lightKelvin) || 4500)),
              ),
            };
    const id = draft.id ?? slugifyProfileId(trimmedName, deskProfiles);
    const candidate: DeskProfile = {
      id,
      name: trimmedName,
      ...(draft.pageId ? { pageId: draft.pageId } : {}),
      ...(mpVal != null ? { mouseProfile: mpVal } : {}),
      ...(dpiVal != null ? { mouseDpi: dpiVal } : {}),
      ...(light ? { light } : {}),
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

  const {
    data: { mouse, light, bluetooth },
    activeMouseId,
    feedback,
    request,
  } = accessories;

  const detectedMice = desk?.mice ?? [];
  const detectedDecks = desk?.decks ?? [];
  const detectedKeyboards = desk?.keyboards ?? [];
  const btDevices =
    bluetooth && bluetooth.length > 0 ? bluetooth : (desk?.bluetooth ?? []);

  const inputs = deskInputs(detectedKeyboards, btDevices);
  const hasPhysicalDeck = Boolean(deckConnected || detectedDecks.length > 0);
  const primaryDeckName = detectedDecks[0]?.name || deckModel.shortName;

  const knownNames = new Set(
    [mouse?.name, ...detectedMice.map((m) => m.name), ...detectedKeyboards]
      .filter(Boolean)
      .map((n) => n!.toLowerCase()),
  );
  const uniqueBtCount = btDevices.filter(
    (b) => !knownNames.has(b.name.toLowerCase()),
  ).length;

  const connectedCount =
    (mouse ? Math.max(1, detectedMice.length) : detectedMice.length) +
    (hasPhysicalDeck ? Math.max(1, detectedDecks.length) : 0) +
    (light ? 1 : 0) +
    detectedKeyboards.length +
    uniqueBtCount;

  const details = mouse?.details ?? null;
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

  return (
    <main className="deviceWorkspace">
      <div className="workspace wsCanvasWrap">
        <nav className="row msNav">
          <div className="msTitleGroup">
            <h1>Desk</h1>
            <span className="msSubPill">
              {connectedCount > 0
                ? `${connectedCount} active`
                : "Peripheral hub"}
            </span>
          </div>
          <div className="spacer" />
        </nav>

        <div className="wsScroll">
          {(feedback.mouse.error || feedback.light.error) && (
            <div role="alert" className="wsAlert">
              {feedback.mouse.error || feedback.light.error}
            </div>
          )}

          {/* Unified Desk Profiles Strip — Dead-simple surface + Customize second layer */}
          <section className="dhProfilesWrap" aria-label="Desk Profiles">
            <div className="dhProfilesHead">
              <span className="msMicroLabel">DESK PROFILES</span>
              <button
                type="button"
                className={
                  "dhCustomizeBtn" + (customizing ? " active" : "")
                }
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

            <div className="dhProfileStrip" role="group" aria-label="Switch desk profile">
              {deskProfiles.map((profile) => {
                const isActive = activeDeskProfile === profile.id;
                const badges = profileBadges(profile, pages);
                return (
                  <button
                    key={profile.id}
                    type="button"
                    data-desk-profile={profile.id}
                    aria-pressed={isActive}
                    className={"dhProfilePill" + (isActive ? " active" : "")}
                    onClick={() => onApplyDeskProfile(profile)}
                  >
                    <span className="dhProfileTop">
                      <i className="dhProfileDot" aria-hidden />
                      <strong>{profile.name}</strong>
                    </span>
                    {badges.length > 0 && (
                      <span className="dhProfileMeta">
                        {badges.join(" · ")}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {customizing && (
              <div className="dhProfileEditor">
                <div className="dhEditorTop">
                  <div className="dhEditorHeadCopy">
                    <strong>Manage Desk Profiles</strong>
                    <small>
                      Coordinate Stream Deck page, mouse profile / DPI, Key
                      Light and optional app auto-switch in one click.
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
              </div>
            )}
          </section>

          <div className="dhGrid">
            {/* 1. Mice Card */}
            <section className="dhCard dhCardWide dhMice" aria-label="Mice">
              <MouseSilhouette
                connected={Boolean(mouse)}
                activeDpi={mouse?.dpi ?? null}
                charging={mouseCharging}
                vendor={details?.vendor ?? detectedMice[0]?.vendor}
                model={mouse?.name ?? detectedMice[0]?.name}
                freeSpin={details?.wheel?.smartShiftMode === "Free-spin"}
              />
              <div className="dhCardHead">
                <div className="dhCardIdentity">
                  <div className="dhCardTitleWrap">
                    <span className="msMicroLabel">
                      {detectedMice.length > 1
                        ? `MICE · ${detectedMice.length} DETECTED`
                        : "MOUSE"}
                    </span>
                    <h2>{mouseTitle}</h2>
                    <span className="dhCardSub">{mouseSubtitle}</span>
                  </div>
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
                    <ArrowRight size={14} />
                  </button>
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
                <div className="dhMouseMetrics">
                  <div className={"dhMetric " + mouseBatteryTone}>
                    <span className="msMicroLabel">
                      {mouseCharging ? (
                        <BatteryCharging size={12} />
                      ) : mouseBatteryTone === "critical" ? (
                        <BatteryWarning size={12} />
                      ) : (
                        <Battery size={12} />
                      )}
                      BATTERY
                    </span>
                    <div className="dhMetricVal">
                      {mouseBattery == null ? "—" : `${mouseBattery}%`}
                    </div>
                    {mouseBattery != null && (
                      <div className="dhBar" aria-hidden>
                        <i
                          style={{
                            width: `${Math.max(0, Math.min(100, mouseBattery))}%`,
                          }}
                        />
                      </div>
                    )}
                    <span className="dhMetricMeta">
                      {mouseCharging
                        ? "Charging"
                        : mouseBatteryTone === "critical"
                          ? "Low — plug in soon"
                          : details?.batteryLevel || "Discharging"}
                    </span>
                  </div>

                  <div className="dhMetric">
                    <span className="msMicroLabel">SENSITIVITY</span>
                    <div className="dhMetricVal">
                      {mouse.dpi == null ? "—" : mouse.dpi.toLocaleString()}
                      {mouse.dpi != null && <span className="msUnit">DPI</span>}
                    </div>
                    {mouse.canSetDpi ? (
                      <div
                        className="dhDpiRow"
                        role="group"
                        aria-label="Quick DPI presets"
                      >
                        {QUICK_DPI_STEPS.map((step) => {
                          const isCurrent = mouse.dpi === step;
                          return (
                            <button
                              key={step}
                              type="button"
                              className={
                                "dhDpiBtn" + (isCurrent ? " active" : "")
                              }
                              aria-pressed={isCurrent}
                              disabled={feedback.mouse.pending}
                              onClick={() =>
                                request("mouse", "apply", String(step))
                              }
                            >
                              {step}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <span className="dhMetricMeta">Read-only sensor</span>
                    )}
                  </div>

                  <div className="dhMetric">
                    <span className="msMicroLabel">POLLING</span>
                    <div className="dhMetricVal">
                      {details?.reportRateHz ?? "—"}
                      {details?.reportRateHz != null && (
                        <span className="msUnit">Hz</span>
                      )}
                    </div>
                    <span className="dhMetricMeta">
                      {details?.reportRateHz
                        ? `${(1000 / details.reportRateHz).toFixed(details.reportRateHz > 1000 ? 2 : 1)} ms report`
                        : details?.transport || "USB / Wireless"}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="dhConnectStrip">
                  <span className="dhCardSub">
                    {detectedMice.length > 0
                      ? "Ready to read live battery, DPI, polling rate & onboard profiles."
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
                    {feedback.mouse.pending ? "Connecting…" : "Connect mouse"}
                  </button>
                </div>
              )}
            </section>

            {/* 2. Desk Lighting Card */}
            <section className="dhCard" aria-label="Desk Lighting">
              <div className="dhCardHead">
                <div className="dhCardTitleWrap">
                  <span className="msMicroLabel">Desk lighting</span>
                  <h2>Elgato Key Light</h2>
                </div>
                <span className={"dhStatePill" + (light?.on ? " live" : "")}>
                  <i aria-hidden />
                  {light ? (light.on ? "On" : "Off") : "Offline"}
                </span>
              </div>

              <div className="dhPreview">
                <KeyLightPanel
                  connected={Boolean(light)}
                  on={Boolean(light?.on)}
                  brightness={light?.brightness ?? 0}
                  kelvin={light?.kelvin ?? 4500}
                />
                {light ? (
                  <div className="dhLightStats">
                    <div className="dhLightStat">
                      <span className="msMicroLabel">BRIGHTNESS</span>
                      <strong>{light.brightness}%</strong>
                      <div className="dhBar" aria-hidden>
                        <i
                          style={{
                            width: `${light.on ? light.brightness : 0}%`,
                            background: kelvinTrackFill(light.kelvin, light.on),
                          }}
                        />
                      </div>
                    </div>
                    <div className="dhLightStat">
                      <span className="msMicroLabel">TEMPERATURE</span>
                      <strong>
                        <i
                          className="dhKelvinDot"
                          style={{ background: kelvinColor(light.kelvin) }}
                          aria-hidden
                        />
                        {light.kelvin} K
                      </strong>
                      <span className="dhCardSub">
                        {kelvinTag(light.kelvin)}
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="msCaption">
                    Connect over Wi-Fi to set brightness and color temperature.
                  </p>
                )}
              </div>

              <div className="dhCardFoot">
                {light ? (
                  <button
                    type="button"
                    className={"dhPowerBtn" + (light.on ? " on" : "")}
                    disabled={feedback.light.pending}
                    onClick={() => request("light", "apply", "toggle")}
                  >
                    <Power size={14} />
                    {light.on ? "Turn off" : "Turn on"}
                  </button>
                ) : (
                  <span className="dhCardSub">Local Wi-Fi</span>
                )}
                <button
                  type="button"
                  className="dhJumpBtn"
                  onClick={() => onOpenWorkspace("lights")}
                >
                  Lights Studio
                  <ArrowRight size={14} />
                </button>
              </div>
            </section>

            {/* 3. Control Surface / Deck & Pad Card */}
            <section className="dhCard" aria-label="Control Surface">
              <div className="dhCardHead">
                <div className="dhCardTitleWrap">
                  <span className="msMicroLabel">CONTROL SURFACE</span>
                  <h2>{primaryDeckName}</h2>
                </div>
                <span
                  className={"dhStatePill" + (hasPhysicalDeck ? " live" : "")}
                >
                  <i aria-hidden />
                  {hasPhysicalDeck ? "Live" : "Simulator"}
                </span>
              </div>

              <div className="dhPreview">
                <div
                  className="dhDeckChassis"
                  style={{
                    gridTemplateColumns: `repeat(${deckModel.columns}, minmax(0, 1fr))`,
                  }}
                  aria-hidden
                >
                  {deckKeyIndices.map((i) => {
                    const key = activePage.keys[i];
                    const filled = key && !empty(key);
                    return (
                      <i
                        key={i}
                        className={"dhDeckCap" + (filled ? " filled" : "")}
                        style={filled ? { color: key.color } : undefined}
                      >
                        {filled && <Glyph name={key.icon} size={12} />}
                      </i>
                    );
                  })}
                </div>
                <div className="dhDeckMeta">
                  <span className="msMicroLabel">ACTIVE PAGE</span>
                  <strong>{activePage.name}</strong>
                  <small>
                    {configuredKeys} of {deckModel.keyCount} keys assigned
                  </small>
                </div>
              </div>

              <div className="dhCardFoot">
                <span className="dhCardSub">
                  {deckModel.columns}×{deckModel.rows} layout
                  {deckModel.dials.length > 0 &&
                    ` · ${deckModel.dials.length} ${deckModel.dials.length === 1 ? "dial" : "dials"}`}
                </span>
                <button
                  type="button"
                  className="dhJumpBtn"
                  onClick={() => onOpenWorkspace("deck")}
                >
                  Edit layout
                  <ArrowRight size={14} />
                </button>
              </div>
            </section>

            {/* 4. Keyboards & Bluetooth Power Card */}
            <section
              className="dhCard dhCardWide"
              aria-label="Keyboards and Bluetooth Power"
            >
              <div className="dhCardHead">
                <div className="dhCardTitleWrap">
                  <h2>Keyboards &amp; Bluetooth</h2>
                </div>
                <span className="dhStatePill">
                  {inputs.length > 0
                    ? `${inputs.length} detected`
                    : "Listening"}
                </span>
              </div>

              {inputs.length === 0 ? (
                <div className="dhEmptyLedger">
                  Connected keyboards and Bluetooth battery levels appear here
                  automatically.
                </div>
              ) : (
                <InputLedger inputs={inputs} />
              )}
            </section>
          </div>
        </div>
      </div>

      {/* Right Studio Inspector */}
      <aside className="wsAside">
        <div className="inspectHeader row">
          <div className="mini msMiniBadge">
            <LayoutGrid size={20} color="#fafaf9" />
          </div>
          <div className="title">
            <small>DECKSMITH</small>
            <h2>Desk controls</h2>
          </div>
        </div>

        <div className="wsAsideScroll">
          <section className="msAsideBlock">
            <h3>Quick actions</h3>
            <div className="dhQuickList">
              <button
                type="button"
                className="dhQuickItem"
                onClick={() => onOpenWorkspace("mouse")}
              >
                <Mouse size={15} />
                <span className="dhQuickCopy">
                  <strong>Mouse Studio</strong>
                  <small>
                    {mouse
                      ? `${mouse.name ?? "Mouse"} · ${mouse.dpi ?? "—"} DPI`
                      : "DPI, polling & onboard memory"}
                  </small>
                </span>
                <ChevronRight size={14} />
              </button>

              <button
                type="button"
                className="dhQuickItem"
                onClick={() => onOpenWorkspace("lights")}
              >
                <Lightbulb size={15} />
                <span className="dhQuickCopy">
                  <strong>Lights Studio</strong>
                  <small>
                    {light
                      ? light.on
                        ? `On · ${light.brightness}% · ${light.kelvin} K`
                        : "Off"
                      : "Brightness & Kelvin scenes"}
                  </small>
                </span>
                <ChevronRight size={14} />
              </button>

              <button
                type="button"
                className="dhQuickItem"
                onClick={() => onOpenWorkspace("deck")}
              >
                <Grid2X2 size={15} />
                <span className="dhQuickCopy">
                  <strong>Control Pad</strong>
                  <small>
                    {primaryDeckName} · {activePage.name}
                  </small>
                </span>
                <ChevronRight size={14} />
              </button>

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
            </div>
          </section>

          <section className="msAsideBlock">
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
                      onClick={() => {
                        onReloadCatalogs();
                        setReloaded(true);
                        window.setTimeout(() => setReloaded(false), 1600);
                      }}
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
        </div>
      </aside>
    </main>
  );
}
