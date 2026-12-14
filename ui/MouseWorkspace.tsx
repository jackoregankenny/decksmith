import { useEffect, useState } from "react";
import {
  Battery,
  BatteryCharging,
  BatteryWarning,
  Bluetooth,
  Cpu,
  Gauge,
  Grid2X2,
  Keyboard,
  Layers,
  Mouse,
  Plug,
  RefreshCw,
  Save,
  SlidersHorizontal,
} from "lucide-react";
import type { useAccessories } from "./Accessories";
import type { BatteryHistorySnapshot, MouseProfileInfo } from "./Widgets";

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
      <div className="batteryGraphEmpty">
        <span>Battery history</span>
        <small>
          Recording locally — trend appears as battery changes or every 15 min.
        </small>
      </div>
    );
  }

  const w = 520;
  const h = 56;
  const padX = 6;
  const padY = 7;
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
    <div className="batteryGraph">
      <div className="batteryGraphHead">
        <span>Battery history · last {formatDuration(spanMin)}</span>
        <small>
          {history?.ratePerHour != null && history?.estimatedMinutes != null
            ? `${history.ratePerHour > 0 ? "+" : ""}${history.ratePerHour}%/hr · ~${formatDuration(history.estimatedMinutes)} ${charging ? "to full" : "left"}`
            : `${points[0].percent}% → ${last.p.percent}% (${points.length} samples)`}
        </small>
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="batterySvg"
        role="img"
        aria-label={`Battery history from ${points[0].percent}% to ${last.p.percent}%`}
      >
        <defs>
          <linearGradient id="battFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.22" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0.01" />
          </linearGradient>
        </defs>
        <line
          x1={padX}
          y1={lowY}
          x2={w - padX}
          y2={lowY}
          stroke="#d9412638"
          strokeDasharray="3 3"
          strokeWidth="1"
        />
        <path d={area} fill="url(#battFill)" />
        <path
          d={line}
          fill="none"
          stroke={stroke}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx={last.x} cy={last.y} r="3.5" fill={stroke} />
      </svg>
    </div>
  );
}

function MouseGraphic({
  activeLayer,
  activeDpi,
  charging,
  connected,
  vendor,
}: {
  activeLayer: "normal" | "shift";
  activeDpi: number | null;
  charging: boolean;
  connected: boolean;
  vendor?: string;
}) {
  const accent = charging
    ? "#45d483"
    : vendor === "Razer"
      ? "#44d62c"
      : activeLayer === "shift"
        ? "#65c7ff"
        : "#ff5b24";
  return (
    <div className={"mouseHeroArt" + (connected ? " live" : "")} aria-hidden>
      <svg viewBox="0 0 180 250" width="144" height="200">
        <defs>
          <linearGradient id="mouseShell" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#35373d" />
            <stop offset="100%" stopColor="#1b1c20" />
          </linearGradient>
          <linearGradient id="mouseGlow" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={accent} stopOpacity="0.95" />
            <stop offset="100%" stopColor={accent} stopOpacity="0.1" />
          </linearGradient>
        </defs>
        {/* Main sculpted body */}
        <path
          d="M52 24 C74 12, 114 14, 134 32 C152 50, 156 96, 150 156 C144 206, 122 234, 90 236 C58 238, 36 212, 32 164 C28 134, 22 122, 22 104 C22 86, 30 78, 34 62 C38 42, 42 30, 52 24 Z"
          fill="url(#mouseShell)"
          stroke="#4a4d55"
          strokeWidth="2"
        />
        {/* Split button seam */}
        <path
          d="M90 16 L90 102 M36 96 Q90 108 148 92"
          fill="none"
          stroke="#101114"
          strokeWidth="2.5"
        />
        {/* Scroll wheel */}
        <rect
          x="82"
          y="34"
          width="16"
          height="36"
          rx="7"
          fill="#121316"
          stroke="#595d68"
          strokeWidth="1.5"
        />
        <line x1="90" y1="40" x2="90" y2="64" stroke="#8a8f9c" strokeWidth="2" strokeDasharray="3 3" />
        {/* G7 / G8 DPI buttons on left shoulder */}
        <rect x="42" y="42" width="11" height="17" rx="3" fill={connected ? "#ff5b24" : "#44474f"} opacity="0.9" />
        <rect x="42" y="63" width="11" height="17" rx="3" fill={connected ? "#ff824d" : "#44474f"} opacity="0.85" />
        {/* Thumb G4 / G5 + Sniper DPI-Shift paddle */}
        <rect x="26" y="88" width="9" height="22" rx="3" fill={connected ? "#65c7ff" : "#44474f"} opacity="0.9" />
        <rect x="26" y="114" width="9" height="20" rx="3" fill={connected ? "#65c7ff" : "#44474f"} opacity="0.65" />
        <path
          d="M23 138 L35 138 L35 158 L25 154 Z"
          fill={activeLayer === "shift" ? "#65c7ff" : connected ? "#ffca5e" : "#44474f"}
          opacity="0.9"
        />
        {/* Accent RGB lightstrip */}
        <path
          d="M54 118 Q90 132 132 114"
          fill="none"
          stroke={connected ? "url(#mouseGlow)" : "#3c3e45"}
          strokeWidth="5"
          strokeLinecap="round"
        />
        {/* DPI indicator dots */}
        <circle cx="78" cy="146" r="3" fill={connected ? "#ff5b24" : "#3a3d45"} />
        <circle cx="90" cy="148" r="3" fill={connected ? "#ff5b24" : "#3a3d45"} />
        <circle cx="102" cy="146" r="3" fill={connected && (activeDpi ?? 0) >= 1600 ? "#ff5b24" : "#3a3d45"} />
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
    <section className="wsAsideSection">
      <h3>
        <Save size={15} /> Edit Profile {profile.index} memory
      </h3>
      <div className="stageGrid">
        {stages.map((val, i) => (
          <label key={i} className="stageField">
            <span>S{i + 1}</span>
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
      <div className="row wrapRow">
        <label className="compactField">
          <span>Default stage</span>
          <select
            aria-label="Default onboard DPI stage"
            value={defaultIndex}
            onChange={(e) => setDefaultIndex(Number(e.target.value))}
          >
            {stages.map((v, i) => (
              <option key={i} value={i}>
                Stage {i + 1} ({v})
              </option>
            ))}
          </select>
        </label>
        <label className="compactField">
          <span>DPI-Shift</span>
          <select
            aria-label="Onboard DPI-Shift stage"
            value={shiftIndex}
            onChange={(e) => setShiftIndex(Number(e.target.value))}
          >
            {stages.map((v, i) => (
              <option key={i} value={i}>
                Stage {i + 1} ({v})
              </option>
            ))}
          </select>
        </label>
      </div>
      {supportedRates.length > 0 && (
        <label className="compactField">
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
        {pending ? "Writing mouse memory…" : "Save to mouse memory"}
      </button>
      <small className="wsHint">
        Backs up the original sector locally before writing and confirms CRC-16
        checksum on readback. Buttons and lighting stay untouched.
      </small>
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

  return (
    <main className="deviceWorkspace">
      <div className="workspace wsCanvasWrap">
        <nav className="row">
          <h1>{mouse?.name || "Mouse"}</h1>
          {mouse && (
            <span className="layerTag">
              {details?.transport || "HID++ 2.0"}
            </span>
          )}
          <div className="spacer" />
          {mouse ? (
            <div className="row" style={{ gap: 8 }}>
              <button
                className="soft"
                disabled={feedback.mouse.pending}
                onClick={() => request("mouse", "connect")}
              >
                <RefreshCw size={15} />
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
          {desk && desk.mice.length > 1 && (
            <div className="multiDeviceStrip" role="region" aria-label="Detected mice">
              <small className="wsHint">
                {desk.mice.length} mice detected on this PC
              </small>
              <div className="pillRow">
                {desk.mice.map((item) => {
                  const isCurrent =
                    activeMouseId === item.id ||
                    (!activeMouseId && mouse?.name === item.name);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-mouse-pick={item.id}
                      className={"profilePill" + (isCurrent ? " active" : "")}
                      disabled={feedback.mouse.pending || isCurrent}
                      onClick={() => request("mouse", "connect", item.id)}
                    >
                      {item.name} · {item.vendor}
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
            <div className="wsEmptyHero">
              <MouseGraphic
                activeLayer="normal"
                activeDpi={null}
                charging={false}
                connected={false}
              />
              <div className="wsEmptyCopy">
                <h2>Control your mouse without vendor bloatware</h2>
                <p>
                  Replaces <strong>Logitech G HUB</strong>,{" "}
                  <strong>Logitech Options+</strong>, and{" "}
                  <strong>Razer Synapse</strong> in one tiny user-mode app.
                  Inspect live battery &amp; drain graphs, set any supported
                  DPI, adjust polling rate (up to 8000 Hz), toggle MX
                  SmartShift &amp; Easy-Switch, and edit onboard profiles—with
                  zero kernel drivers.
                </p>
                <div className="row wrapRow">
                  <button
                    className="primary"
                    disabled={feedback.mouse.pending}
                    onClick={() => request("mouse", "connect")}
                  >
                    <Mouse size={16} />
                    {feedback.mouse.pending
                      ? "Scanning Logitech & Razer…"
                      : "Connect Logitech or Razer mouse"}
                  </button>
                  <button className="soft" onClick={openControllers}>
                    <Grid2X2 size={16} />
                    Bind any mouse’s buttons
                  </button>
                </div>
                <small className="wsHint">
                  Any wired, 2.4 GHz or Bluetooth mouse can also trigger
                  Decksmith actions (Back, Forward, Middle, Scroll &amp; Tilt)
                  under Controllers — no vendor software required.
                </small>
              </div>
            </div>
          ) : (
            <div className="wsGrid">
              {/* Top hero summary card */}
              <section className="wsCard wsHeroCard">
                <MouseGraphic
                  activeLayer={layer}
                  activeDpi={mouse.dpi}
                  charging={!!mouse.charging}
                  connected
                  vendor={details?.vendor}
                />
                <div className="wsHeroStats">
                  <div className="statGrid">
                    <div className={"statBox " + batteryTone}>
                      <span className="statLabel">
                        {mouse.charging ? (
                          <BatteryCharging size={14} />
                        ) : batteryTone === "critical" ? (
                          <BatteryWarning size={14} />
                        ) : (
                          <Battery size={14} />
                        )}
                        Battery
                      </span>
                      <strong className="statValue">
                        {mouse.battery == null ? "N/A" : `${mouse.battery}%`}
                      </strong>
                      <span className="statSub">
                        {mouse.charging
                          ? "Charging"
                          : details?.batteryLevel || "Discharging"}
                      </span>
                      {mouse.battery != null && (
                        <div className="statBar">
                          <i style={{ width: `${Math.max(4, mouse.battery)}%` }} />
                        </div>
                      )}
                    </div>

                    <div className="statBox">
                      <span className="statLabel">
                        <Gauge size={14} /> Live sensitivity
                      </span>
                      <strong className="statValue">
                        {mouse.dpi == null ? "N/A" : mouse.dpi.toLocaleString()}
                      </strong>
                      <span className="statSub">
                        {details?.dpiMin != null && details?.dpiMax != null
                          ? `DPI (${details.dpiMin}–${details.dpiMax.toLocaleString()})`
                          : "DPI"}
                      </span>
                    </div>

                    <div className="statBox">
                      <span className="statLabel">
                        <Cpu size={14} /> Polling &amp; mode
                      </span>
                      <strong className="statValue">
                        {details?.reportRateHz
                          ? `${details.reportRateHz} Hz`
                          : "—"}
                      </strong>
                      <span className="statSub">
                        {details?.mode || "Connected"}
                      </span>
                    </div>
                  </div>

                  {details && (
                    <div className="wsMetaRow">
                      {details.firmware && (
                        <span className="chip">FW {details.firmware}</span>
                      )}
                      {details.profileCount != null && (
                        <span className="chip">
                          {details.profileCount} onboard slots
                        </span>
                      )}
                      {activeProfile && (
                        <span className="chip">
                          {activeProfile.dpiStages.length} stored DPI stages
                        </span>
                      )}
                      {details.buttonCount != null && (
                        <span className="chip">
                          {details.buttonCount}+ hardware buttons
                        </span>
                      )}
                    </div>
                  )}

                  {mouse.battery != null && (
                    <BatterySparkline
                      history={batteryHistory}
                      charging={!!mouse.charging}
                    />
                  )}
                </div>
              </section>

              {/* Live DPI Control Card */}
              <section className="wsCard">
                <div className="wsCardHead">
                  <h3>
                    <SlidersHorizontal size={15} /> Live DPI control
                  </h3>
                  {details?.dpiStep != null && (
                    <small className="wsHint">Step {details.dpiStep} DPI</small>
                  )}
                </div>

                {activeProfile && activeProfile.dpiStages.length > 0 && (
                  <div className="wsStageRow">
                    {activeProfile.dpiStages.map((stage, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className={
                          "wsStageCard" + (mouse.dpi === stage ? " active" : "")
                        }
                        disabled={feedback.mouse.pending}
                        onClick={() => request("mouse", "apply", String(stage))}
                      >
                        <span className="wsStageTag">
                          {idx === activeProfile.defaultDpiIndex
                            ? "Default"
                            : idx === activeProfile.shiftDpiIndex
                              ? "Shift"
                              : `Stage ${idx + 1}`}
                        </span>
                        <strong>{stage}</strong>
                        <small>DPI</small>
                      </button>
                    ))}
                  </div>
                )}

                {mouse.canSetDpi ? (
                  details?.dpiList ? (
                    <div className="row">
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
                    <div className="row">
                      <input
                        aria-label="Live DPI slider"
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
                        className="dpiInput"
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
                        {feedback.mouse.pending ? "Applying…" : "Apply DPI"}
                      </button>
                    </div>
                  )
                ) : (
                  <small className="wsHint">
                    This mouse did not report an adjustable DPI range.
                  </small>
                )}
                {details?.canSetPollingRate &&
                  details.supportedReportRates.length > 1 && (
                    <div className="row wrapRow">
                      <small className="wsHint">Live polling rate:</small>
                      <div className="pillRow">
                        {details.supportedReportRates.map((hz) => (
                          <button
                            key={hz}
                            type="button"
                            className={
                              "profilePill" +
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

              {/* Onboard Profiles & Stored Button Map Card */}
              {details && details.profiles.length > 0 && (
                <section className="wsCard">
                  <div className="wsCardHead">
                    <h3>
                      <Layers size={15} /> Onboard profiles &amp; stored buttons
                    </h3>
                    <small className="wsHint">
                      {details.profiles.filter((p) => p.enabled).length} of{" "}
                      {details.profileCount ?? details.profiles.length} enabled
                    </small>
                  </div>

                  <div className="pillRow">
                    {details.profiles.map((p) => (
                      <button
                        key={p.index}
                        type="button"
                        className={
                          "profilePill" + (p.active ? " active" : "")
                        }
                        disabled={
                          feedback.mouse.pending || !p.enabled || p.active
                        }
                        onClick={() =>
                          request("mouse", "profile", String(p.index))
                        }
                      >
                        Profile {p.index}
                        {p.enabled
                          ? p.reportRateHz
                            ? ` · ${p.reportRateHz} Hz`
                            : ""
                          : " · Unused"}
                      </button>
                    ))}
                  </div>

                  {activeProfile && activeProfile.buttons.length > 0 && (
                    <>
                      <div className="row">
                        <div className="mode row">
                          <button
                            aria-pressed={layer === "normal"}
                            onClick={() => setLayer("normal")}
                          >
                            Normal ({activeProfile.buttons.length})
                          </button>
                          <button
                            aria-pressed={layer === "shift"}
                            onClick={() => setLayer("shift")}
                            disabled={activeProfile.shiftButtons.length === 0}
                          >
                            G-Shift ({activeProfile.shiftButtons.length})
                          </button>
                        </div>
                      </div>
                      <div className="buttonMapGrid">
                        {(layer === "normal"
                          ? activeProfile.buttons
                          : activeProfile.shiftButtons
                        ).map((entry) => {
                          const [id, ...rest] = entry.split(": ");
                          return (
                            <div key={entry} className="buttonMapItem">
                              <span className="btnBadge">{id}</span>
                              <span>{rest.join(": ")}</span>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </section>
              )}

              {/* Options+ / MX Wheel & Easy-Switch Controls (shown only when hardware exposes them) */}
              {(details?.wheel || details?.easySwitch) && (
                <section className="wsCard">
                  <div className="wsCardHead">
                    <h3>
                      <SlidersHorizontal size={15} /> Wheel &amp; host controls
                    </h3>
                    <small className="wsHint">Live hardware settings</small>
                  </div>
                  {details.wheel?.hasSmartShift && (
                    <div className="row wrapRow">
                      <div className="mode row">
                        <button
                          aria-pressed={
                            details.wheel.smartShiftMode === "Ratchet"
                          }
                          disabled={feedback.mouse.pending}
                          onClick={() =>
                            request(
                              "mouse",
                              "smartShift",
                              JSON.stringify({
                                mode: "Ratchet",
                                threshold:
                                  details.wheel?.smartShiftThreshold ?? 15,
                                torque: details.wheel?.torque,
                              }),
                            )
                          }
                        >
                          Ratchet
                        </button>
                        <button
                          aria-pressed={
                            details.wheel.smartShiftMode === "Free-spin"
                          }
                          disabled={feedback.mouse.pending}
                          onClick={() =>
                            request(
                              "mouse",
                              "smartShift",
                              JSON.stringify({
                                mode: "Free-spin",
                                threshold:
                                  details.wheel?.smartShiftThreshold ?? 15,
                                torque: details.wheel?.torque,
                              }),
                            )
                          }
                        >
                          Free-spin
                        </button>
                      </div>
                      <small className="wsHint">
                        SmartShift:{" "}
                        {details.wheel.smartShiftThreshold === 255
                          ? "Manual"
                          : `Auto (${details.wheel.smartShiftThreshold})`}
                      </small>
                    </div>
                  )}
                  <div className="pillRow">
                    {details.wheel?.hasInvertScroll && (
                      <button
                        type="button"
                        className={
                          "profilePill" +
                          (details.wheel.scrollInverted ? " active" : "")
                        }
                        disabled={feedback.mouse.pending}
                        onClick={() =>
                          request(
                            "mouse",
                            "scrollInvert",
                            String(!details.wheel?.scrollInverted),
                          )
                        }
                      >
                        Scroll:{" "}
                        {details.wheel.scrollInverted ? "Inverted" : "Standard"}
                      </button>
                    )}
                    {details.wheel?.hasThumbInvert && (
                      <button
                        type="button"
                        className={
                          "profilePill" +
                          (details.wheel.thumbInverted ? " active" : "")
                        }
                        disabled={feedback.mouse.pending}
                        onClick={() =>
                          request(
                            "mouse",
                            "thumbInvert",
                            String(!details.wheel?.thumbInverted),
                          )
                        }
                      >
                        Thumb wheel:{" "}
                        {details.wheel.thumbInverted ? "Inverted" : "Standard"}
                      </button>
                    )}
                    {details.easySwitch &&
                      Array.from(
                        { length: details.easySwitch.hostCount },
                        (_, i) => i + 1,
                      ).map((host) => (
                        <button
                          key={host}
                          type="button"
                          className={
                            "profilePill" +
                            (details.easySwitch?.currentHost === host
                              ? " active"
                              : "")
                          }
                          disabled={
                            feedback.mouse.pending ||
                            details.easySwitch?.currentHost === host
                          }
                          onClick={() => request("mouse", "host", String(host))}
                        >
                          Host {host}
                        </button>
                      ))}
                  </div>
                </section>
              )}

              {details?.extraControls && details.extraControls.length > 0 && (
                <section className="wsCard">
                  <div className="wsCardHead">
                    <h3>
                      <Layers size={15} /> Hardware controls (Options+)
                    </h3>
                    <small className="wsHint">
                      {details.extraControls.length} detected
                    </small>
                  </div>
                  <div className="buttonMapGrid">
                    {details.extraControls.map((entry) => {
                      const [id, ...rest] = entry.split(": ");
                      return (
                        <div key={entry} className="buttonMapItem">
                          <span className="btnBadge">{id}</span>
                          <span>{rest.join(": ")}</span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right Inspector Aside */}
      <aside className="wsAside">
        <div className="wsAsideScroll">
          {mouse &&
          details?.canEditOnboard &&
          activeProfile &&
          details.dpiMin != null &&
          details.dpiMax != null &&
          details.dpiStep != null ? (
            <OnboardProfilePanel
              profile={activeProfile}
              min={details.dpiMin}
              max={details.dpiMax}
              step={details.dpiStep}
              supportedRates={details.supportedReportRates}
              pending={feedback.mouse.pending}
              onSave={(payload) => request("mouse", "saveProfile", payload)}
            />
          ) : (
            <section className="wsAsideSection">
              <h3>Onboard memory</h3>
              <p className="wsHint">
                {mouse
                  ? "This mouse exposes read-only or host-managed settings. Live DPI and battery are available on the left."
                  : "Connect a Logitech HID++ 2.0 mouse to inspect its stored profiles, DPI stages, polling rates and button layout."}
              </p>
            </section>
          )}

          {details && details.features.length > 0 && (
            <section className="wsAsideSection">
              <h3>What’s inside this mouse</h3>
              <div className="chipRow">
                {details.features.map((f) => (
                  <span key={f} className="chip">
                    {f}
                  </span>
                ))}
              </div>
              {details.supportedReportRates.length > 0 && (
                <small className="wsHint">
                  Supported polling: {details.supportedReportRates.join(" / ")}{" "}
                  Hz
                </small>
              )}
            </section>
          )}

          <section className="wsAsideSection">
            <h3>Per-app button automation</h3>
            <p className="wsHint">
              Map Back, Forward, Middle click, scroll wheel or horizontal tilt
              from any mouse to hotkeys, media, Key Light controls, or Deck
              pages.
            </p>
            <button className="soft fullBtn" onClick={openControllers}>
              <Grid2X2 size={15} />
              Open mouse button bindings
            </button>
          </section>

          {desk && desk.keyboards.length > 0 && (
            <section className="wsAsideSection">
              <h3>
                <Keyboard size={15} /> Keyboards on your desk
              </h3>
              <div className="chipRow">
                {desk.keyboards.map((kb) => (
                  <span key={kb} className="chip">
                    {kb}
                  </span>
                ))}
              </div>
              <small className="wsHint">
                Assign separate macro keys or media buttons from any keyboard
                under Controllers.
              </small>
            </section>
          )}

          {bluetooth && bluetooth.length > 0 && (
            <section className="wsAsideSection">
              <h3>
                <Bluetooth size={15} /> Bluetooth batteries
              </h3>
              <div className="chipRow">
                {bluetooth.map((b) => (
                  <span key={b.name} className="chip">
                    {b.name}: {b.battery}%
                  </span>
                ))}
              </div>
            </section>
          )}
        </div>
      </aside>
    </main>
  );
}
