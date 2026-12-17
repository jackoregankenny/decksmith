import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { Plug, Power, Sun, Thermometer } from "lucide-react";
import type { useAccessories } from "./Accessories";
import "./lights.css";

const KELVIN_MIN = 2900;
const KELVIN_MAX = 7000;
const DEBOUNCE_MS = 160;
const BRIGHTNESS_STOPS = [25, 50, 75, 100] as const;

type Rgb = [number, number, number];

// Blackbody spectrum anchor stops matching the Kelvin slider gradient
const SPECTRUM_STOPS: ReadonlyArray<{ t: number; rgb: Rgb }> = [
  { t: 0, rgb: [255, 157, 71] }, // 2900 K — warm tungsten (#ff9d47)
  { t: 0.35, rgb: [255, 210, 157] }, // ~4335 K — warm studio (#ffd29d)
  { t: 0.65, rgb: [255, 246, 234] }, // ~5565 K — daylight neutral (#fff6ea)
  { t: 1, rgb: [200, 227, 255] }, // 7000 K — crisp cool (#c8e3ff)
];

// Slightly deeper chromatic curve so a 4px brightness bar stays crisp on light and dark surfaces
const TRACK_FILL_STOPS: ReadonlyArray<{ t: number; rgb: Rgb }> = [
  { t: 0, rgb: [242, 134, 46] },
  { t: 0.35, rgb: [232, 174, 102] },
  { t: 0.65, rgb: [186, 179, 166] },
  { t: 1, rgb: [108, 164, 235] },
];

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

function sampleStops(
  stops: ReadonlyArray<{ t: number; rgb: Rgb }>,
  t: number,
): Rgb {
  const x = clamp(t, 0, 1);
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (x <= b.t) {
      const u = (x - a.t) / (b.t - a.t || 1);
      return [
        Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * u),
        Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * u),
        Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * u),
      ];
    }
  }
  return stops[stops.length - 1].rgb;
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const u = clamp(t, 0, 1);
  return [
    Math.round(a[0] + (b[0] - a[0]) * u),
    Math.round(a[1] + (b[1] - a[1]) * u),
    Math.round(a[2] + (b[2] - a[2]) * u),
  ];
}

function rgbCss([r, g, b]: Rgb, alpha?: number) {
  return alpha == null
    ? `rgb(${r}, ${g}, ${b})`
    : `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
}

function kelvinRatio(kelvin: number) {
  return clamp((kelvin - KELVIN_MIN) / (KELVIN_MAX - KELVIN_MIN), 0, 1);
}

function kelvinRgb(kelvin: number): Rgb {
  return sampleStops(SPECTRUM_STOPS, kelvinRatio(kelvin));
}

function kelvinColor(kelvin: number) {
  return rgbCss(kelvinRgb(kelvin));
}

function kelvinTrackFill(kelvin: number, lit: boolean) {
  if (!lit) return "#8d9099";
  const t = kelvinRatio(kelvin);
  const deep = sampleStops(TRACK_FILL_STOPS, t);
  const bright = sampleStops(SPECTRUM_STOPS, t);
  return `linear-gradient(90deg, ${rgbCss(deep)}, ${rgbCss(mixRgb(deep, bright, 0.45))})`;
}

function kelvinTag(kelvin: number) {
  if (kelvin < 3150) return "Warm tungsten";
  if (kelvin < 4000) return "Warm desk";
  if (kelvin < 5050) return "Studio neutral";
  if (kelvin < 6050) return "Daylight";
  return "Crisp cool";
}

const scenes = [
  { name: "Soft warm", detail: "2900 K", kelvin: 2900 },
  { name: "Warm desk", detail: "3400 K", kelvin: 3400 },
  { name: "Studio neutral", detail: "4500 K", kelvin: 4500 },
  { name: "Daylight focus", detail: "5600 K", kelvin: 5600 },
  { name: "Crisp cool", detail: "6500 K", kelvin: 6500 },
] as const;

// Precision inline SVG Elgato Key Light LED Softbox Panel inside the matte obsidian stage.
function KeyLightPanel({
  on,
  brightness,
  kelvin,
  connected,
}: {
  on: boolean;
  brightness: number;
  kelvin: number;
  connected: boolean;
}) {
  const lit = connected && on;
  const bNorm = clamp(brightness / 100, 0.01, 1);
  const baseRgb = kelvinRgb(kelvin);
  const darkPanel: Rgb = [32, 34, 41];
  const whiteHot: Rgb = [255, 254, 250];

  // Physical dimming response: smooth luminance ramp from dim frosted ember to full studio bloom
  const lum = 0.3 + bNorm * 0.7;
  const coreRgb = mixRgb(
    darkPanel,
    mixRgb(baseRgb, whiteHot, 0.28 + bNorm * 0.5),
    lum,
  );
  const midRgb = mixRgb(darkPanel, baseRgb, 0.24 + bNorm * 0.76);
  const edgeRgb = mixRgb(darkPanel, baseRgb, 0.16 + bNorm * 0.62);

  const glowOpacity = lit ? 0.14 + bNorm * 0.42 : 0;
  const glowScale = lit ? 0.84 + bNorm * 0.28 : 0.72;

  return (
    <div className="lsHardwareStage" aria-hidden>
      <div
        className="lsStageGlow"
        style={{
          background: rgbCss(baseRgb),
          opacity: glowOpacity,
          transform: `translateX(-50%) scale(${glowScale.toFixed(3)})`,
        }}
      />
      <svg
        viewBox="0 0 168 214"
        width="168"
        height="214"
        className="lsPanelSvg"
      >
        <defs>
          <linearGradient id="lsChassisGrad" x1="0.1" y1="0" x2="0.9" y2="1">
            <stop offset="0%" stopColor="#353841" />
            <stop offset="48%" stopColor="#212328" />
            <stop offset="100%" stopColor="#141519" />
          </linearGradient>
          <linearGradient id="lsRimGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.24" />
            <stop offset="45%" stopColor="#ffffff" stopOpacity="0.06" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.45" />
          </linearGradient>
          <linearGradient id="lsPoleGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#15161a" />
            <stop offset="35%" stopColor="#3c3f49" />
            <stop offset="65%" stopColor="#262830" />
            <stop offset="100%" stopColor="#121317" />
          </linearGradient>
          <linearGradient id="lsCollarGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#191a1f" />
            <stop offset="42%" stopColor="#4a4d59" />
            <stop offset="100%" stopColor="#17181d" />
          </linearGradient>
          <linearGradient id="lsUnlitGlass" x1="0.1" y1="0" x2="0.85" y2="1">
            <stop offset="0%" stopColor="#2f323a" />
            <stop offset="52%" stopColor="#23252c" />
            <stop offset="100%" stopColor="#1b1d23" />
          </linearGradient>
          <linearGradient id="lsGlassSheen" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.075" />
            <stop offset="38%" stopColor="#ffffff" stopOpacity="0.02" />
            <stop offset="60%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <radialGradient
            id="lsDiffuserBloom"
            cx="50%"
            cy="44%"
            r="68%"
            fx="50%"
            fy="40%"
          >
            <stop offset="0%" stopColor={rgbCss(coreRgb)} />
            <stop offset="56%" stopColor={rgbCss(midRgb)} />
            <stop offset="100%" stopColor={rgbCss(edgeRgb)} />
          </radialGradient>
          <filter
            id="lsPanelShadow"
            x="-20%"
            y="-14%"
            width="140%"
            height="140%"
          >
            <feDropShadow
              dx="0"
              dy="12"
              stdDeviation="9"
              floodColor="#000000"
              floodOpacity="0.46"
            />
          </filter>
          <filter
            id="lsDiffuserHalo"
            x="-22%"
            y="-22%"
            width="144%"
            height="144%"
          >
            <feGaussianBlur stdDeviation="5.5" />
          </filter>
        </defs>

        {/* Telescopic anodized aluminum pole & ball-head mount */}
        <rect
          x="78.5"
          y="150"
          width="11"
          height="64"
          fill="url(#lsPoleGrad)"
        />
        <rect
          x="75.5"
          y="174"
          width="17"
          height="10"
          rx="2.5"
          fill="url(#lsCollarGrad)"
          stroke="#ffffff18"
          strokeWidth="0.7"
        />
        <line
          x1="78"
          y1="177.5"
          x2="90"
          y2="177.5"
          stroke="#0b0c0f"
          strokeWidth="0.9"
          opacity="0.65"
        />
        <line
          x1="78"
          y1="180.5"
          x2="90"
          y2="180.5"
          stroke="#0b0c0f"
          strokeWidth="0.9"
          opacity="0.65"
        />
        {/* Gimbal ball-head joint */}
        <rect
          x="74"
          y="145"
          width="20"
          height="9"
          rx="3"
          fill="#1b1c21"
          stroke="#ffffff14"
          strokeWidth="0.75"
        />
        <circle
          cx="84"
          cy="155"
          r="5"
          fill="url(#lsCollarGrad)"
          stroke="#ffffff18"
          strokeWidth="0.7"
        />

        {/* Soft ambient cast halo behind panel when lit */}
        {lit && (
          <rect
            x="23"
            y="31"
            width="122"
            height="106"
            rx="11"
            fill={rgbCss(baseRgb)}
            fillOpacity={0.14 + bNorm * 0.34}
            filter="url(#lsDiffuserHalo)"
          />
        )}

        {/* Matte anodized outer chassis */}
        <rect
          x="20"
          y="26"
          width="128"
          height="120"
          rx="12"
          fill="url(#lsChassisGrad)"
          stroke="url(#lsRimGrad)"
          strokeWidth="1.4"
          filter="url(#lsPanelShadow)"
        />

        {/* Subtle chassis chamfer inner line */}
        <rect
          x="22.5"
          y="28.5"
          width="123"
          height="115"
          rx="10"
          fill="none"
          stroke="#0b0c0f"
          strokeWidth="0.9"
          opacity="0.75"
        />

        {/* Recessed diffuser channel */}
        <rect
          x="26.5"
          y="32.5"
          width="115"
          height="96"
          rx="7.5"
          fill="#0e0f13"
          stroke="#ffffff12"
          strokeWidth="0.75"
        />

        {/* Frosted acrylic LED diffuser surface */}
        <rect
          x="28"
          y="34"
          width="112"
          height="93"
          rx="6.2"
          fill={lit ? "url(#lsDiffuserBloom)" : "url(#lsUnlitGlass)"}
          stroke={
            lit
              ? rgbCss(mixRgb(baseRgb, whiteHot, 0.35), 0.35 + bNorm * 0.45)
              : "#ffffff12"
          }
          strokeWidth="1"
        />

        {/* Frosted optical surface sheen / specular nuance */}
        {lit ? (
          <rect
            x="30"
            y="36"
            width="108"
            height="89"
            rx="5"
            fill="none"
            stroke="#ffffff"
            strokeOpacity={0.12 + bNorm * 0.24}
            strokeWidth="0.8"
          />
        ) : (
          <>
            <path
              d="M34 34 L134 34 Q140 34 140 40 L140 62 L28 96 L28 40 Q28 34 34 34 Z"
              fill="url(#lsGlassSheen)"
            />
            <line
              x1="36"
              y1="35.2"
              x2="132"
              y2="35.2"
              stroke="#ffffff"
              strokeOpacity="0.09"
              strokeWidth="0.75"
            />
          </>
        )}

        {/* Bottom bezel micro-details: status LED pip & matte monogram */}
        <circle
          cx="40"
          cy="137.2"
          r="1.9"
          fill={lit ? rgbCss(mixRgb(baseRgb, whiteHot, 0.4)) : "#363842"}
        />
        {lit && (
          <circle
            cx="40"
            cy="137.2"
            r="4.2"
            fill={rgbCss(baseRgb)}
            fillOpacity={0.28 + bNorm * 0.32}
          />
        )}
        <text
          x="84"
          y="139.6"
          textAnchor="middle"
          fill="#ffffff"
          fillOpacity={lit ? "0.28" : "0.18"}
          fontSize="6.6"
          fontFamily="Consolas, monospace"
          letterSpacing="2.4"
        >
          KEY LIGHT
        </text>
        {/* Right-side tactile bezel vent ticks */}
        <g stroke="#ffffff" strokeOpacity="0.14" strokeWidth="1" strokeLinecap="round">
          <line x1="122" y1="137.2" x2="124.5" y2="137.2" />
          <line x1="127.5" y1="137.2" x2="130" y2="137.2" />
        </g>
      </svg>
      <div className="lsStageVignette" />
    </div>
  );
}

// Custom tactile 4px hairline slider with 160ms drag debounce and immediate pointer-up / keyboard commit.
function HairlineSlider({
  ariaLabel,
  value,
  valueText,
  min,
  max,
  step,
  bigStep,
  disabled,
  spectrum,
  fillBackground,
  fillGlow,
  thumbCoreColor,
  onChange,
  onCommit,
  onDraggingChange,
}: {
  ariaLabel: string;
  value: number;
  valueText: string;
  min: number;
  max: number;
  step: number;
  bigStep: number;
  disabled?: boolean;
  spectrum?: boolean;
  fillBackground?: string;
  fillGlow?: string;
  thumbCoreColor?: string;
  onChange: (next: number) => void;
  onCommit: (next: number) => void;
  onDraggingChange?: (dragging: boolean) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const draggingRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const latestRef = useRef(value);
  const committedRef = useRef(value);

  useEffect(() => {
    if (!draggingRef.current) {
      latestRef.current = value;
      committedRef.current = value;
    }
  }, [value]);

  useEffect(
    () => () => {
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  function snap(raw: number) {
    const stepped = Math.round((raw - min) / step) * step + min;
    return clamp(stepped, min, max);
  }

  function valueFromClientX(clientX: number) {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return latestRef.current;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    return snap(min + ratio * (max - min));
  }

  function scheduleCommit(next: number) {
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (next !== committedRef.current) {
        committedRef.current = next;
        onCommit(next);
      }
    }, DEBOUNCE_MS);
  }

  function commitNow(next: number) {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (next !== committedRef.current) {
      committedRef.current = next;
      onCommit(next);
    }
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    setDragging(true);
    onDraggingChange?.(true);

    const next = valueFromClientX(e.clientX);
    latestRef.current = next;
    onChange(next);
    scheduleCommit(next);
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return;
    const next = valueFromClientX(e.clientX);
    if (next !== latestRef.current) {
      latestRef.current = next;
      onChange(next);
      scheduleCommit(next);
    }
  }

  function finishPointer(e: PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    draggingRef.current = false;
    setDragging(false);
    onDraggingChange?.(false);
    commitNow(latestRef.current);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;
    let next: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      next = snap(value + step);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      next = snap(value - step);
    } else if (e.key === "PageUp") {
      next = snap(value + bigStep);
    } else if (e.key === "PageDown") {
      next = snap(value - bigStep);
    } else if (e.key === "Home") {
      next = min;
    } else if (e.key === "End") {
      next = max;
    }
    if (next == null) return;
    e.preventDefault();
    latestRef.current = next;
    onChange(next);
    commitNow(next);
  }

  const pct = clamp(((value - min) / (max - min)) * 100, 0, 100);

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
      aria-disabled={disabled || undefined}
      className={"lsSlider" + (dragging ? " dragging" : "")}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={finishPointer}
      onKeyDown={handleKeyDown}
    >
      <div className={"lsTrack" + (spectrum ? " spectrum" : "")}>
        {!spectrum && (
          <div
            className="lsTrackFill"
            style={{
              width: `${pct}%`,
              background: fillBackground,
              boxShadow: fillGlow,
            }}
          />
        )}
      </div>
      <div className="lsThumb" style={{ left: `${pct}%` }}>
        {thumbCoreColor && (
          <span
            className="lsThumbCore"
            style={{ backgroundColor: thumbCoreColor }}
          />
        )}
      </div>
    </div>
  );
}

export function LightsWorkspace({
  state,
}: {
  state: ReturnType<typeof useAccessories>;
}) {
  const {
    data: { light },
    feedback,
    request,
  } = state;
  const [address, setAddress] = useState(light?.address ?? "");
  const [brightness, setBrightness] = useState(light?.brightness ?? 65);
  const [kelvin, setKelvin] = useState(light?.kelvin ?? 4500);
  const draggingBrightnessRef = useRef(false);
  const draggingKelvinRef = useRef(false);

  useEffect(() => {
    if (!light) return;
    setAddress(light.address);
    if (!draggingBrightnessRef.current) setBrightness(light.brightness);
    if (!draggingKelvinRef.current) setKelvin(light.kelvin);
  }, [light?.address, light?.brightness, light?.kelvin]);

  const lit = Boolean(light?.on);
  const kRgb = kelvinRgb(kelvin);
  const kColor = rgbCss(kRgb);
  const warmth = kelvinTag(kelvin);
  const kelvinPct = kelvinRatio(kelvin) * 100;
  const bNorm = clamp(brightness / 100, 0.05, 1);

  return (
    <main className="deviceWorkspace lsWorkspace">
      <div className="workspace wsCanvasWrap">
        <nav className="row msNav">
          <div className="msTitleGroup">
            <h1>{light ? "Elgato Key Light" : "Lights"}</h1>
            {light && <span className="msSubPill">{light.address}</span>}
          </div>
          <div className="spacer" />
          {light && (
            <div className="row" style={{ gap: 6 }}>
              <button
                type="button"
                className={"lsPowerBtn" + (light.on ? " on" : "")}
                disabled={feedback.light.pending}
                onClick={() => request("light", "apply", "toggle")}
              >
                <i
                  className="lsPowerLed"
                  style={
                    light.on
                      ? {
                          background: kColor,
                          boxShadow: `0 0 8px ${kColor}`,
                        }
                      : undefined
                  }
                />
                <Power size={14} />
                {light.on ? "Turn off" : "Turn on"}
              </button>
              <button
                type="button"
                disabled={feedback.light.pending}
                onClick={() => request("light", "disconnect")}
              >
                Disconnect
              </button>
            </div>
          )}
        </nav>

        <div className="wsScroll">
          {feedback.light.error && (
            <div role="alert" className="wsAlert">
              {feedback.light.error}
            </div>
          )}

          {!light ? (
            <div className="msEmptyStage">
              <KeyLightPanel
                on={false}
                brightness={0}
                kelvin={4500}
                connected={false}
              />
              <div className="msEmptyCopy">
                <span className="msMicroLabel">DIRECT LAN CONTROL</span>
                <h2>Studio lighting, directly from your desk</h2>
                <p>
                  Enter your Elgato Key Light’s local Wi-Fi IP address to adjust
                  power, brightness, and color temperature from Decksmith — and
                  trigger lighting scenes from Stream Deck keys, mouse buttons,
                  or MIDI faders.
                </p>
                <form
                  className="lsConnectForm"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (address.trim() && !feedback.light.pending) {
                      request("light", "connect", address.trim());
                    }
                  }}
                >
                  <input
                    aria-label="Key Light local IP"
                    className="lsIpInput"
                    placeholder="192.168.1.42"
                    value={address}
                    maxLength={15}
                    onChange={(e) => setAddress(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="primary lsConnectBtn"
                    disabled={feedback.light.pending || !address.trim()}
                  >
                    <Plug size={15} />
                    {feedback.light.pending ? "Connecting…" : "Connect light"}
                  </button>
                </form>
                <p className="msCaption">
                  Connects over local HTTP on port 9123 · No Control Center
                  required.
                </p>
              </div>
            </div>
          ) : (
            <div className="msLayout">
              {/* Unified Hardware Centerpiece Surface */}
              <section className="msSurface msHeroSurface">
                <KeyLightPanel
                  on={light.on}
                  brightness={brightness}
                  kelvin={kelvin}
                  connected
                />

                <div className="msHeroContent">
                  <div className="msMetricsStrip">
                    <div className="msMetric">
                      <span className="msMicroLabel">
                        <Power size={12} />
                        POWER
                      </span>
                      <div className="msMetricValue lsPowerValue">
                        <i
                          className="lsStatusDot"
                          style={
                            lit
                              ? {
                                  background: kColor,
                                  boxShadow: `0 0 8px ${kColor}`,
                                }
                              : undefined
                          }
                        />
                        {light.on ? "On" : "Off"}
                      </div>
                      <div className="msMetricSub">
                        {light.on ? "Illuminating" : "Standby"}
                      </div>
                    </div>

                    <div className="msMetric">
                      <span className="msMicroLabel">
                        <Sun size={12} />
                        BRIGHTNESS
                      </span>
                      <div className="msMetricValue">
                        {brightness}
                        <span className="msUnit">%</span>
                      </div>
                      <div className="msMetricSub">Output level</div>
                      <div className="msHairBar">
                        <i
                          style={{
                            width: `${Math.max(3, brightness)}%`,
                            background: kelvinTrackFill(kelvin, lit),
                          }}
                        />
                      </div>
                    </div>

                    <div className="msMetric">
                      <span className="msMicroLabel">
                        <Thermometer size={12} />
                        TEMPERATURE
                      </span>
                      <div className="msMetricValue">
                        {kelvin}
                        <span className="msUnit">K</span>
                      </div>
                      <div className="msMetricSub">{warmth}</div>
                      <div className="lsTempHairBar" aria-hidden>
                        <i
                          className="lsTempHairPip"
                          style={{ left: `${kelvinPct}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="lsHeroFooter">
                    <span className="msMicroLabel">LUMINAIRE STATUS</span>
                    <span className="lsHeroFooterMeta">
                      <i
                        className="lsHeroSwatch"
                        style={{
                          background: lit ? kColor : "#9b9ea6",
                          boxShadow: lit
                            ? `0 0 8px ${rgbCss(kRgb, 0.7)}, inset 0 0 0 1px rgba(0,0,0,0.18)`
                            : undefined,
                        }}
                      />
                      {lit
                        ? `${brightness}% output · ${kelvin} K (${warmth})`
                        : `Standby · preset to ${brightness}% at ${kelvin} K`}
                    </span>
                  </div>
                </div>
              </section>

              {/* Brightness Control Card */}
              <section className="msSurface">
                <div className="lsControlHeader">
                  <div className="lsControlHeading">
                    <span className="msMicroLabel">
                      <Sun size={12} />
                      BRIGHTNESS
                    </span>
                    <strong className="lsControlValue">{brightness}%</strong>
                  </div>
                  <div className="lsControlActions">
                    <button
                      type="button"
                      className="lsStepBtn"
                      disabled={feedback.light.pending || brightness <= 1}
                      onClick={() => request("light", "apply", "dimmer")}
                    >
                      −5%
                    </button>
                    <button
                      type="button"
                      className="lsStepBtn"
                      disabled={feedback.light.pending || brightness >= 100}
                      onClick={() => request("light", "apply", "brighter")}
                    >
                      +5%
                    </button>
                  </div>
                </div>

                <HairlineSlider
                  ariaLabel="Brightness"
                  value={brightness}
                  valueText={`${brightness}%`}
                  min={1}
                  max={100}
                  step={1}
                  bigStep={10}
                  fillBackground={kelvinTrackFill(kelvin, lit)}
                  fillGlow={
                    lit ? `0 0 10px ${rgbCss(kRgb, 0.48)}` : undefined
                  }
                  thumbCoreColor={lit ? kColor : "#6e717a"}
                  onDraggingChange={(d) => {
                    draggingBrightnessRef.current = d;
                  }}
                  onChange={setBrightness}
                  onCommit={(val) =>
                    request("light", "apply", `brightness:${val}`)
                  }
                />

                <div className="lsStopRow">
                  <span className="msMicroLabel">PRESET STOPS</span>
                  <div className="lsStopPills">
                    {BRIGHTNESS_STOPS.map((stop) => {
                      const active = brightness === stop;
                      return (
                        <button
                          key={stop}
                          type="button"
                          className={"lsStopPill" + (active ? " active" : "")}
                          disabled={feedback.light.pending}
                          onClick={() => {
                            setBrightness(stop);
                            request("light", "apply", `brightness:${stop}`);
                          }}
                        >
                          {stop}%
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* Color Temperature Control Card */}
              <section className="msSurface">
                <div className="lsControlHeader">
                  <div className="lsControlHeading">
                    <span className="msMicroLabel">
                      <Thermometer size={12} />
                      COLOR TEMPERATURE
                    </span>
                    <strong className="lsControlValue">{kelvin} K</strong>
                    <span className="msMicroRight">{warmth}</span>
                  </div>
                  <div className="lsControlActions">
                    <button
                      type="button"
                      className="lsStepBtn"
                      disabled={
                        feedback.light.pending || kelvin <= KELVIN_MIN
                      }
                      onClick={() => request("light", "apply", "warmer")}
                    >
                      Warmer
                    </button>
                    <button
                      type="button"
                      className="lsStepBtn"
                      disabled={
                        feedback.light.pending || kelvin >= KELVIN_MAX
                      }
                      onClick={() => request("light", "apply", "cooler")}
                    >
                      Cooler
                    </button>
                  </div>
                </div>

                <HairlineSlider
                  ariaLabel="Color temperature"
                  value={kelvin}
                  valueText={`${kelvin} K, ${warmth}`}
                  min={KELVIN_MIN}
                  max={KELVIN_MAX}
                  step={100}
                  bigStep={500}
                  spectrum
                  thumbCoreColor={kColor}
                  onDraggingChange={(d) => {
                    draggingKelvinRef.current = d;
                  }}
                  onChange={setKelvin}
                  onCommit={(val) =>
                    request("light", "apply", `temperature:${val}`)
                  }
                />

                <div className="lsScaleTicks" aria-hidden>
                  <span>2900 K</span>
                  <span>4500 K</span>
                  <span>5600 K</span>
                  <span>7000 K</span>
                </div>
              </section>
            </div>
          )}
        </div>
      </div>

      {/* Right Studio Inspector — matches Decksmith's Mouse & Key Inspector geometry */}
      <aside className="wsAside">
        <div className="inspectHeader row">
          <div className={"mini lsMiniBadge" + (lit ? " lit" : "")} aria-hidden>
            <span
              className="lsMiniSoftbox"
              style={
                lit
                  ? {
                      background: `radial-gradient(circle at 46% 42%, #ffffff, ${kColor} 78%)`,
                      boxShadow: `0 0 ${Math.round(8 + bNorm * 10)}px ${rgbCss(kRgb, 0.65)}`,
                    }
                  : undefined
              }
            />
          </div>
          <div className="title">
            <small>ELGATO · LOCAL LAN</small>
            <h2>{light ? "Key Light" : "Studio Lighting"}</h2>
          </div>
        </div>

        <div className="wsAsideScroll">
          <section className="msAsideBlock">
            <div className="msAsideHead">
              <h3>Quick presets</h3>
              <span className="msMicroLabel">KELVIN SCENES</span>
            </div>
            <div className="lsSceneList">
              {scenes.map((scene) => {
                const isActive =
                  Boolean(light) && Math.abs(kelvin - scene.kelvin) <= 150;
                const dotColor = kelvinColor(scene.kelvin);
                return (
                  <button
                    key={scene.name}
                    type="button"
                    className={"lsSceneCard" + (isActive ? " active" : "")}
                    disabled={!light || feedback.light.pending}
                    onClick={() => {
                      setKelvin(scene.kelvin);
                      request("light", "apply", `temperature:${scene.kelvin}`);
                    }}
                  >
                    <i
                      className="lsSceneDot"
                      style={{
                        background: dotColor,
                        boxShadow: isActive
                          ? `0 0 8px ${dotColor}, inset 0 0 0 1px rgba(0,0,0,0.2)`
                          : undefined,
                      }}
                    />
                    <div className="lsSceneBody">
                      <strong>{scene.name}</strong>
                      <span className="lsSceneKelvin">{scene.detail}</span>
                    </div>
                    {isActive && <i className="lsSceneActivePip" aria-hidden />}
                  </button>
                );
              })}
            </div>
          </section>

          {light && (
            <section className="msAsideBlock">
              <div className="msAsideHead">
                <h3>Hardware specs</h3>
                <span className="msMicroLabel">LEDGER</span>
              </div>
              <dl className="lsSpecList">
                <dt>Local IP</dt>
                <dd className="lsSpecMono">{light.address}</dd>
                <dt>Port</dt>
                <dd className="lsSpecMono">9123</dd>
                <dt>Protocol</dt>
                <dd>Direct LAN HTTP</dd>
                <dt>Range</dt>
                <dd className="lsSpecMono">2900–7000 K</dd>
              </dl>
            </section>
          )}

          <section className="msAsideBlock">
            <h3>Desk automation</h3>
            <p className="msCaption">
              Bind any Key Light command to a Stream Deck key, mouse button, or
              MIDI knob to control brightness and warmth smoothly.
            </p>
          </section>
        </div>
      </aside>
    </main>
  );
}
