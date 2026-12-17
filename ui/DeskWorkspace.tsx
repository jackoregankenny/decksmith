import { useState } from "react";
import {
  ArrowRight,
  Battery,
  BatteryCharging,
  BatteryWarning,
  ChevronRight,
  Footprints,
  Grid2X2,
  Lightbulb,
  LayoutGrid,
  Mouse,
  Plug,
  Power,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import type { useAccessories } from "./Accessories";
import type { DeskPresence, RuntimeInfo } from "./bridge";
import type { DeckHardwareModel } from "./DeckHardware";
import { empty, type Page } from "./model";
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

export function DeskWorkspace({
  accessories,
  desk,
  runtime,
  activePage,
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
  deckConnected: boolean;
  deckModel: DeckHardwareModel;
  onOpenWorkspace: (ws: "desk" | "mouse" | "lights" | "deck") => void;
  onOpenControllers: () => void;
  onOpenDevices: () => void;
  onReloadCatalogs?: () => void;
  onRollbackOverlay?: () => void;
}) {
  const [reloaded, setReloaded] = useState(false);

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
