import { useState } from "react";
import {
  ArrowRight,
  Battery,
  BatteryCharging,
  BatteryWarning,
  Bluetooth,
  ChevronRight,
  Footprints,
  Grid2X2,
  Keyboard,
  Lightbulb,
  Mouse,
  Plug,
  Power,
  RefreshCw,
} from "lucide-react";
import type { useAccessories } from "./Accessories";
import type { DeskPresence, RuntimeInfo } from "./bridge";
import type { DeckHardwareModel } from "./DeckHardware";
import { empty, type Page } from "./model";
import "./desk-workspace.css";

const QUICK_DPI_STEPS = [800, 1600, 2400] as const;

function kelvinColor(kelvin: number) {
  const t = Math.max(0, Math.min(1, (kelvin - 2900) / (7000 - 2900)));
  const r = Math.round(255 - t * 35);
  const g = Math.round(188 + t * 52);
  const b = Math.round(118 + t * 137);
  return `rgb(${r}, ${g}, ${b})`;
}

function QuickMouseThumb({
  connected,
  charging,
  critical,
}: {
  connected: boolean;
  charging: boolean;
  critical: boolean;
}) {
  const led = !connected
    ? "#6d7078"
    : charging
      ? "#45d483"
      : critical
        ? "#e5482e"
        : "#ff5b24";

  return (
    <div className={"dhMouseThumb" + (connected ? " live" : "")} aria-hidden>
      <svg viewBox="0 0 36 48" width="28" height="38">
        <path
          className="dhMouseBody"
          d="M11 6 C15 3.5, 22 3.5, 26 7 C29.5 10.5, 30.5 20, 29.5 31 C28.5 40.5, 24 44.5, 18 44.5 C12 44.5, 7.5 40.5, 6.5 31 C5.5 20, 6.5 10.5, 11 6 Z"
          strokeWidth="1.2"
        />
        <line
          className="dhMouseSeam"
          x1="18"
          y1="5"
          x2="18"
          y2="18"
          strokeWidth="1.2"
        />
        <rect
          className="dhMouseWheel"
          x="16.2"
          y="9"
          width="3.6"
          height="8"
          rx="1.8"
        />
        <path
          d="M12.5 24.5 Q18 26.8 23.5 24.5"
          fill="none"
          stroke={led}
          strokeOpacity={connected ? "0.95" : "0.45"}
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}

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

  const hasPhysicalDeck = Boolean(deckConnected || detectedDecks.length > 0);
  const primaryDeckName = detectedDecks[0]?.name || deckModel.shortName;

  const knownNames = new Set(
    [
      mouse?.name,
      ...detectedMice.map((m) => m.name),
      ...detectedKeyboards,
    ]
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

  const mouseTitle =
    mouse?.name || detectedMice[0]?.name || "No mouse connected";
  const mouseSubtitle = mouse
    ? [details?.vendor, details?.transport, details?.mode]
        .filter(Boolean)
        .join(" · ") || "Connected over HID"
    : detectedMice.length > 0
      ? `${detectedMice[0].vendor} · ${detectedMice[0].transport}`
      : "Logitech G HUB, Options+ & Razer HID";

  const lightGlow = light?.on ? kelvinColor(light.kelvin) : null;
  const lightOpacity = light?.on
    ? 0.45 + (Math.max(1, light.brightness) / 100) * 0.55
    : 1;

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
              {connectedCount > 0 ? `${connectedCount} active` : "Peripheral hub"}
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
            <section className="dhCard dhCardWide" aria-label="Mice">
              <div className="dhCardHead">
                <div className="dhCardIdentity">
                  <QuickMouseThumb
                    connected={Boolean(mouse)}
                    charging={mouseCharging}
                    critical={mouseBatteryTone === "critical"}
                  />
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
                    Open Mouse Studio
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
                  <span className="msMicroLabel">SWITCH MOUSE</span>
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
                          className={"msSegBtn" + (isCurrent ? " active" : "")}
                          disabled={feedback.mouse.pending || isCurrent}
                          onClick={() => request("mouse", "connect", item.id)}
                        >
                          {item.name}
                          <span className="msSegVendor">{item.vendor}</span>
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
                            width: `${Math.max(4, Math.min(100, mouseBattery))}%`,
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
                <div className="dhCardIdentity">
                  <div
                    className={"dhLightSwatch" + (light?.on ? " on" : "")}
                    style={
                      lightGlow
                        ? {
                            background: `radial-gradient(circle at 38% 32%, #ffffff, ${lightGlow})`,
                            boxShadow: `0 10px 28px -4px ${lightGlow}`,
                            opacity: lightOpacity,
                          }
                        : undefined
                    }
                    aria-hidden
                  >
                    <Lightbulb size={22} />
                  </div>
                  <div className="dhCardTitleWrap">
                    <span className="msMicroLabel">DESK LIGHTING</span>
                    <h2>Elgato Key Light</h2>
                    <span className="dhCardSub">
                      {light
                        ? light.on
                          ? `${light.brightness}% · ${light.kelvin} K`
                          : `Off · ${light.address}`
                        : "Local Wi-Fi · Direct control"}
                    </span>
                  </div>
                </div>
              </div>

              {light ? (
                <div className="dhLightStats">
                  <div className="dhLightStat">
                    <span className="msMicroLabel">BRIGHTNESS</span>
                    <strong>{light.brightness}%</strong>
                    <div className="dhBar" aria-hidden>
                      <i
                        style={{
                          width: `${light.on ? Math.max(4, light.brightness) : 0}%`,
                          background: lightGlow ?? "#9c9ea3",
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
                      {light.kelvin <= 3500
                        ? "Warm desk"
                        : light.kelvin >= 5400
                          ? "Daylight cool"
                          : "Studio neutral"}
                    </span>
                  </div>
                </div>
              ) : (
                <p className="msCaption">
                  Control power, brightness, and warm-to-cool Kelvin presets
                  over your local network—or trigger scenes from deck keys.
                </p>
              )}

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
                  <span className="dhStatePill">
                    <i aria-hidden />
                    Offline
                  </span>
                )}
                <button
                  type="button"
                  className="dhJumpBtn"
                  onClick={() => onOpenWorkspace("lights")}
                >
                  Open Lights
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
                  <span className="dhCardSub">
                    {deckModel.columns}×{deckModel.rows} layout
                    {deckModel.dials.length > 0
                      ? ` · ${deckModel.dials.length} ${deckModel.dials.length === 1 ? "dial" : "dials"}`
                      : ""}
                  </span>
                </div>
                <span
                  className={
                    "dhStatePill" + (hasPhysicalDeck ? " live" : "")
                  }
                >
                  <i aria-hidden />
                  {hasPhysicalDeck ? "Live" : "Simulator"}
                </span>
              </div>

              <div className="dhDeckPreviewWrap">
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
                        style={filled ? { background: key.color } : undefined}
                      />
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
                  {hasPhysicalDeck ? "USB HID ready" : "Interactive simulator"}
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
                  <span className="msMicroLabel">
                    KEYBOARDS &amp; BLUETOOTH POWER
                  </span>
                  <h2>Desk power &amp; input devices</h2>
                </div>
                <span className="dhStatePill">
                  {detectedKeyboards.length + btDevices.length > 0
                    ? `${detectedKeyboards.length + btDevices.length} detected`
                    : "Listening"}
                </span>
              </div>

              {detectedKeyboards.length === 0 && btDevices.length === 0 ? (
                <div className="dhEmptyLedger">
                  No desk keyboards or Bluetooth GATT battery readings detected
                  yet. Supported wireless peripherals appear here automatically.
                </div>
              ) : (
                <div className="dhPowerLedger">
                  {detectedKeyboards.map((kb) => (
                    <div key={`kb-${kb}`} className="dhPowerRow">
                      <div className="dhPowerLeft">
                        <Keyboard size={15} />
                        <span className="dhPowerName">{kb}</span>
                      </div>
                      <div className="dhPowerRight">
                        <span className="dhStatePill">Keyboard · HID</span>
                      </div>
                    </div>
                  ))}
                  {btDevices.map((bt) => {
                    const level = Math.max(0, Math.min(100, bt.battery));
                    const tone =
                      level <= 20 ? "critical" : level <= 35 ? "warn" : "";
                    return (
                      <div key={`bt-${bt.name}`} className="dhPowerRow">
                        <div className="dhPowerLeft">
                          <Bluetooth size={15} />
                          <span className="dhPowerName">{bt.name}</span>
                        </div>
                        <div className="dhPowerRight">
                          <div
                            className={"dhBtBarWrap" + (tone ? ` ${tone}` : "")}
                            aria-hidden
                          >
                            <i style={{ width: `${Math.max(4, level)}%` }} />
                          </div>
                          <span
                            className={"dhBtPct" + (tone === "critical" ? " critical" : "")}
                          >
                            {level}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>

      {/* Right Studio Inspector */}
      <aside className="wsAside">
        <div className="inspectHeader row">
          <div className="mini msMiniBadge">
            <Grid2X2 size={20} color="#fafaf9" />
          </div>
          <div className="title">
            <small>DECKSMITH · PERIPHERAL HUB</small>
            <h2>All devices</h2>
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
                <dd>Local-first · Zero drivers</dd>
              </div>
              <div className="dhSpecRow">
                <dt>Active page</dt>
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
                </>
              )}
            </dl>
            {runtime && onReloadCatalogs && (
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
          </section>
        </div>
      </aside>
    </main>
  );
}
