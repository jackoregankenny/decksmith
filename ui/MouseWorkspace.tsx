import { useEffect, useState } from "react";
import {
  Battery,
  BatteryCharging,
  BatteryWarning,
  Bluetooth,
  Grid2X2,
  Keyboard,
  Mouse,
  Plug,
  RefreshCw,
  Save,
} from "lucide-react";
import type { useAccessories } from "./Accessories";
import type { BatteryHistorySnapshot, MouseProfileInfo } from "./Widgets";

function shortMouseName(name: string) {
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
        <span>Recording locally — curve appears after the next change or 15 min</span>
      </div>
    );
  }

  const w = 540;
  const h = 52;
  const padX = 4;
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
    ? "#2f9e66"
    : last.p.percent <= 15
      ? "#d94126"
      : "#ff5b24";
  const spanMin = Math.max(1, Math.round((maxT - minT) / 60));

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
        role="img"
        aria-label={`Battery history from ${points[0].percent}% to ${last.p.percent}%`}
      >
        <defs>
          <linearGradient id="msBattGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.18" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <line
          x1={padX}
          y1={lowY}
          x2={w - padX}
          y2={lowY}
          stroke="#d9412630"
          strokeDasharray="3 4"
          strokeWidth="1"
        />
        <path d={area} fill="url(#msBattGrad)" />
        <path
          d={line}
          fill="none"
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx={last.x} cy={last.y} r="3" fill={stroke} />
      </svg>
    </div>
  );
}

// Sculpted industrial-design top-down hardware illustration matching Decksmith's matte Stream Deck finish.
function MouseSilhouette({
  activeDpi,
  charging,
  connected,
  vendor,
  freeSpin,
}: {
  activeDpi: number | null;
  charging: boolean;
  connected: boolean;
  vendor?: string;
  freeSpin?: boolean;
}) {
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

  return (
    <div className={"msHardwareStage" + (connected ? " live" : "")} aria-hidden>
      <div className="msStageGlow" style={{ background: led }} />
      <svg viewBox="0 0 180 264" width="136" height="200" className="msSvg">
        <defs>
          <linearGradient id="msBodyGrad" x1="0.15" y1="0" x2="0.85" y2="1">
            <stop offset="0%" stopColor="#35373d" />
            <stop offset="45%" stopColor="#232429" />
            <stop offset="100%" stopColor="#16171a" />
          </linearGradient>
          <linearGradient id="msRimGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.22" />
            <stop offset="50%" stopColor="#ffffff" stopOpacity="0.06" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.4" />
          </linearGradient>
          <linearGradient id="msWheelGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#1c1d21" />
            <stop offset="50%" stopColor="#464952" />
            <stop offset="100%" stopColor="#1a1b1f" />
          </linearGradient>
          <filter id="msDrop" x="-20%" y="-10%" width="140%" height="130%">
            <feDropShadow dx="0" dy="14" stdDeviation="10" floodColor="#000000" floodOpacity="0.34" />
          </filter>
        </defs>

        {/* Sculpted outer shell */}
        <path
          d="M52 24 C74 12, 114 13, 134 30 C152 46, 157 94, 152 158 C147 212, 124 244, 90 246 C56 248, 34 218, 30 166 C27 136, 22 122, 22 104 C22 86, 29 76, 33 60 C37 40, 42 30, 52 24 Z"
          fill="url(#msBodyGrad)"
          stroke="url(#msRimGrad)"
          strokeWidth="1.5"
          filter="url(#msDrop)"
        />

        {/* Subtle matte ergonomic contour & button split */}
        <path
          d="M90 15 L90 104"
          stroke="#0e0f12"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          d="M35 98 Q90 112 150 94"
          fill="none"
          stroke="#0e0f12"
          strokeWidth="1.6"
        />
        <path
          d="M35 99.5 Q90 113.5 150 95.5"
          fill="none"
          stroke="#ffffff"
          strokeOpacity="0.06"
          strokeWidth="1"
        />

        {/* Subtle shoulder & thumb sculptural buttons (monochrome hardware finish) */}
        <rect x="41" y="42" width="10" height="17" rx="3" fill="#2c2e34" stroke="#ffffff18" strokeWidth="0.9" />
        <rect x="41" y="63" width="10" height="17" rx="3" fill="#2c2e34" stroke="#ffffff14" strokeWidth="0.9" />
        <rect x="26" y="88" width="7.5" height="22" rx="3" fill="#2f3138" stroke="#ffffff18" strokeWidth="0.9" />
        <rect x="26" y="114" width="7.5" height="20" rx="3" fill="#2b2d33" stroke="#ffffff14" strokeWidth="0.9" />
        <path
          d="M23.5 138 L33.5 138 L33.5 156 L25 153 Z"
          fill="#26282e"
          stroke="#ffffff14"
          strokeWidth="0.9"
        />

        {/* Scroll wheel well + machined metal wheel */}
        <rect
          x="79"
          y="31"
          width="22"
          height="46"
          rx="10"
          fill="#101114"
          stroke="#ffffff12"
          strokeWidth="1"
        />
        <rect
          x="83"
          y="35"
          width="14"
          height="38"
          rx="6"
          fill="url(#msWheelGrad)"
          stroke="#6b6f7b44"
          strokeWidth="1"
        />
        {!freeSpin && (
          <g stroke="#0e0f12" strokeWidth="1.4" opacity="0.7">
            <line x1="85" y1="42" x2="95" y2="42" />
            <line x1="85" y1="48" x2="95" y2="48" />
            <line x1="85" y1="54" x2="95" y2="54" />
            <line x1="85" y1="60" x2="95" y2="60" />
            <line x1="85" y1="66" x2="95" y2="66" />
          </g>
        )}

        {/* Delicate status LED arc */}
        <path
          d="M62 126 Q90 135 118 125"
          fill="none"
          stroke={led}
          strokeOpacity={connected ? "0.9" : "0.25"}
          strokeWidth="2.5"
          strokeLinecap="round"
        />

        {/* 3 hardware DPI micro-LEDs */}
        <circle cx="80" cy="147" r="2.2" fill={dpiDots >= 1 ? led : "#363840"} />
        <circle cx="90" cy="148.5" r="2.2" fill={dpiDots >= 2 ? led : "#363840"} />
        <circle cx="100" cy="147" r="2.2" fill={dpiDots >= 3 ? led : "#363840"} />

        {/* Subtle monogram engraving */}
        <text
          x="90"
          y="214"
          textAnchor="middle"
          fill="#ffffff"
          fillOpacity="0.16"
          fontSize="8.5"
          fontFamily="Consolas, monospace"
          letterSpacing="2.2"
        >
          {(vendor || "MOUSE").toUpperCase()}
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

export function MouseWorkspace({
  state,
  openControllers,
}: {
  state: ReturnType<typeof useAccessories>;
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

  useEffect(() => {
    if (mouse?.dpi != null) setDpi(String(mouse.dpi));
  }, [mouse?.dpi]);

  const details = mouse?.details ?? null;
  const activeProfile = details?.profiles?.find((p) => p.active) ?? null;
  const dpiMin = details?.dpiMin ?? 100;
  const dpiMax = details?.dpiMax ?? 25600;
  const dpiStep = details?.dpiStep ?? 50;
  const sliderMax = Math.min(dpiMax, 6400);
  const parsedDpi = Number(dpi);
  const dpiValid =
    Number.isInteger(parsedDpi) &&
    (details?.dpiList
      ? details.dpiList.includes(parsedDpi)
      : parsedDpi >= dpiMin &&
        parsedDpi <= dpiMax &&
        (parsedDpi - dpiMin) % dpiStep === 0);

  const batteryTone =
    mouse?.charging
      ? "good"
      : mouse?.battery != null && mouse.battery <= 15
        ? "critical"
        : mouse?.battery != null && mouse.battery <= 35
          ? "warn"
          : "good";

  const visibleButtons = activeProfile
    ? layer === "normal"
      ? activeProfile.buttons
      : activeProfile.shiftButtons
    : details?.extraControls ?? [];

  return (
    <main className="deviceWorkspace">
      <div className="workspace wsCanvasWrap">
        <nav className="row msNav">
          <div className="msTitleGroup">
            <h1>{mouse?.name || "Mouse"}</h1>
            {details && (
              <span className="msSubPill">{details.transport}</span>
            )}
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
            <div className="msMultiBar" role="region" aria-label="Detected mice">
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
                      className={"msSegBtn" + (isCurrent ? " active" : "")}
                      disabled={feedback.mouse.pending || isCurrent}
                      onClick={() => request("mouse", "connect", item.id)}
                    >
                      {shortMouseName(item.name)}
                      <span className="msSegVendor">{item.vendor}</span>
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
              />
              <div className="msEmptyCopy">
                <span className="msMicroLabel">DIRECT HID CONTROL</span>
                <h2>Your mouse, without G HUB, Options+ or Synapse</h2>
                <p>
                  A calm, lightweight replacement for Logitech G HUB, Options+,
                  and Razer Synapse. Track live battery curves, tune hardware
                  DPI and polling up to 8000 Hz, toggle MX SmartShift and
                  Easy-Switch, and edit onboard profiles directly over user-mode
                  HID.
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
                        value={Math.min(
                          sliderMax,
                          Math.max(dpiMin, parsedDpi || dpiMin),
                        )}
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

              {/* Onboard Profiles & Stored Button Ledger */}
              {((details && details.profiles.length > 0) ||
                visibleButtons.length > 0) && (
                <section className="msSurface">
                  <div className="msSectionBar">
                    <span className="msMicroLabel">
                      {details && details.profiles.length > 0
                        ? "Onboard profiles & buttons"
                        : "Hardware controls"}
                    </span>
                    {details && details.profiles.length > 0 && (
                      <span className="msMicroRight">
                        {details.profiles.filter((p) => p.enabled).length} of{" "}
                        {details.profileCount ?? details.profiles.length}{" "}
                        enabled
                      </span>
                    )}
                  </div>

                  {details && details.profiles.length > 0 && (
                    <div className="msProfileToolbar">
                      <div className="msSegmentGroup">
                        {details.profiles.map((p) => (
                          <button
                            key={p.index}
                            type="button"
                            className={
                              "msSegBtn" + (p.active ? " active" : "")
                            }
                            disabled={
                              feedback.mouse.pending || !p.enabled || p.active
                            }
                            onClick={() =>
                              request("mouse", "profile", String(p.index))
                            }
                          >
                            P{p.index}
                            {p.enabled && p.reportRateHz
                              ? ` · ${p.reportRateHz}Hz`
                              : !p.enabled
                                ? " · Off"
                                : ""}
                          </button>
                        ))}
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
                            disabled={activeProfile.shiftButtons.length === 0}
                            onClick={() => setLayer("shift")}
                          >
                            G-Shift ({activeProfile.shiftButtons.length})
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {visibleButtons.length > 0 && (
                    <div className="msKeyLedger">
                      {visibleButtons.map((entry) => {
                        const [id, ...rest] = entry.split(": ");
                        return (
                          <div key={entry} className="msLedgerRow">
                            <kbd className="msKeycap">{id}</kbd>
                            <span>{rest.join(": ")}</span>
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
              {mouse?.name
                ? shortMouseName(mouse.name)
                : "No mouse connected"}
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

          {details && (
            <section className="msAsideBlock">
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
                    <dd>
                      {details.profileCount} profiles · 5 DPI stages
                    </dd>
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

          {desk && desk.keyboards.length > 0 && (
            <section className="msAsideBlock">
              <h3>
                <Keyboard size={14} /> Desk keyboards
              </h3>
              <ul className="msDeviceList">
                {desk.keyboards.map((kb) => (
                  <li key={kb}>{kb}</li>
                ))}
              </ul>
            </section>
          )}

          {bluetooth && bluetooth.length > 0 && (
            <section className="msAsideBlock">
              <h3>
                <Bluetooth size={14} /> Bluetooth batteries
              </h3>
              <ul className="msDeviceList">
                {bluetooth.map((b) => (
                  <li key={b.name} className="msBtRow">
                    <span>{b.name}</span>
                    <strong>{b.battery}%</strong>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="msAsideBlock">
            <h3>Button automation</h3>
            <p className="msCaption">
              Bind Back, Forward, Middle click, scroll or tilt from any mouse to
              shortcuts, Key Light controls, or Deck pages.
            </p>
            <button className="soft fullBtn" onClick={openControllers}>
              <Grid2X2 size={14} />
              Open button bindings
            </button>
          </section>
        </div>
      </aside>
    </main>
  );
}
