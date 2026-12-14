import { useEffect, useState } from "react";
import { Lightbulb, Plug, Power, Sun, Thermometer } from "lucide-react";
import type { useAccessories } from "./Accessories";

function kelvinColor(kelvin: number) {
  const t = Math.max(0, Math.min(1, (kelvin - 2900) / (7000 - 2900)));
  const r = Math.round(255 - t * 35);
  const g = Math.round(188 + t * 52);
  const b = Math.round(118 + t * 137);
  return `rgb(${r}, ${g}, ${b})`;
}

const scenes = [
  { name: "Soft warm", detail: "2900 K", kelvin: 2900 },
  { name: "Warm desk", detail: "3400 K", kelvin: 3400 },
  { name: "Studio neutral", detail: "4500 K", kelvin: 4500 },
  { name: "Daylight focus", detail: "5600 K", kelvin: 5600 },
  { name: "Crisp cool", detail: "6500 K", kelvin: 6500 },
];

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

  useEffect(() => {
    if (light) {
      setAddress(light.address);
      setBrightness(light.brightness);
      setKelvin(light.kelvin);
    }
  }, [light?.address, light?.brightness, light?.kelvin]);

  const glow = light?.on ? kelvinColor(kelvin) : "#c8c7c3";

  return (
    <main className="deviceWorkspace">
      <div className="workspace wsCanvasWrap">
        <nav className="row">
          <h1>Lights</h1>
          {light && (
            <span className="layerTag">
              {light.on ? `${light.brightness}% · ${light.kelvin} K` : "Off"}
            </span>
          )}
          <div className="spacer" />
          {light && (
            <button
              disabled={feedback.light.pending}
              onClick={() => request("light", "disconnect")}
            >
              Disconnect
            </button>
          )}
        </nav>

        <div className="wsScroll">
          {feedback.light.error && (
            <div role="alert" className="wsAlert">
              {feedback.light.error}
            </div>
          )}

          {!light ? (
            <div className="wsEmptyHero">
              <div className="lightPreviewOrb off" aria-hidden>
                <Lightbulb size={42} />
              </div>
              <div className="wsEmptyCopy">
                <h2>Direct local control for Elgato Key Light</h2>
                <p>
                  Enter your Key Light’s local Wi-Fi IP address to control
                  power, brightness and color temperature right from Decksmith —
                  and trigger lighting scenes from Stream Deck keys, mouse
                  buttons, or MIDI faders.
                </p>
                <div className="row">
                  <input
                    aria-label="Key Light local IP"
                    placeholder="192.168.1.42"
                    value={address}
                    maxLength={15}
                    onChange={(e) => setAddress(e.target.value)}
                  />
                  <button
                    className="primary"
                    disabled={feedback.light.pending || !address.trim()}
                    onClick={() => request("light", "connect", address.trim())}
                  >
                    <Plug size={15} />
                    {feedback.light.pending ? "Connecting…" : "Connect light"}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="wsGrid">
              <section className="wsCard lightHeroCard">
                <div
                  className={"lightPreviewOrb" + (light.on ? " on" : " off")}
                  style={{
                    background: light.on
                      ? `radial-gradient(circle at 38% 32%, #ffffff, ${glow})`
                      : undefined,
                    boxShadow: light.on
                      ? `0 18px 48px ${glow}`
                      : undefined,
                    opacity: light.on ? 0.35 + (brightness / 100) * 0.65 : 1,
                  }}
                >
                  <Lightbulb size={40} />
                </div>
                <div className="wsHeroStats">
                  <div className="row">
                    <div>
                      <h2 style={{ margin: 0, fontSize: 20 }}>
                        Elgato Key Light
                      </h2>
                      <small className="wsHint">{light.address}</small>
                    </div>
                    <div className="spacer" />
                    <button
                      className={light.on ? "primary" : "soft"}
                      disabled={feedback.light.pending}
                      onClick={() => request("light", "apply", "toggle")}
                    >
                      <Power size={15} />
                      {light.on ? "Turn off" : "Turn on"}
                    </button>
                  </div>

                  <div className="lightSliders">
                    <label className="lightSliderRow">
                      <span>
                        <Sun size={14} /> Brightness
                      </span>
                      <input
                        aria-label="Brightness"
                        type="range"
                        min={1}
                        max={100}
                        value={brightness}
                        onChange={(e) => setBrightness(Number(e.target.value))}
                      />
                      <output>{brightness}%</output>
                      <button
                        className="soft"
                        disabled={feedback.light.pending}
                        onClick={() =>
                          request("light", "apply", `brightness:${brightness}`)
                        }
                      >
                        Set
                      </button>
                    </label>

                    <label className="lightSliderRow">
                      <span>
                        <Thermometer size={14} /> Temperature
                      </span>
                      <input
                        aria-label="Color temperature"
                        type="range"
                        min={2900}
                        max={7000}
                        step={100}
                        value={kelvin}
                        onChange={(e) => setKelvin(Number(e.target.value))}
                      />
                      <output>{kelvin} K</output>
                      <button
                        className="soft"
                        disabled={feedback.light.pending}
                        onClick={() =>
                          request("light", "apply", `temperature:${kelvin}`)
                        }
                      >
                        Set
                      </button>
                    </label>
                  </div>

                  <div className="pillRow">
                    <button
                      className="stagePill"
                      disabled={feedback.light.pending}
                      onClick={() => request("light", "apply", "dimmer")}
                    >
                      −5%
                    </button>
                    <button
                      className="stagePill"
                      disabled={feedback.light.pending}
                      onClick={() => request("light", "apply", "brighter")}
                    >
                      +5%
                    </button>
                    <button
                      className="stagePill"
                      disabled={feedback.light.pending}
                      onClick={() => request("light", "apply", "warmer")}
                    >
                      Warmer
                    </button>
                    <button
                      className="stagePill"
                      disabled={feedback.light.pending}
                      onClick={() => request("light", "apply", "cooler")}
                    >
                      Cooler
                    </button>
                  </div>
                </div>
              </section>
            </div>
          )}
        </div>
      </div>

      <aside className="wsAside">
        <div className="wsAsideScroll">
          <section className="wsAsideSection">
            <h3>Quick presets</h3>
            <div className="sceneList">
              {scenes.map((scene) => (
                <button
                  key={scene.name}
                  className="sceneBtn"
                  disabled={!light || feedback.light.pending}
                  onClick={() => {
                    setKelvin(scene.kelvin);
                    request("light", "apply", `temperature:${scene.kelvin}`);
                  }}
                >
                  <i
                    className="sceneDot"
                    style={{ background: kelvinColor(scene.kelvin) }}
                  />
                  <div>
                    <strong>{scene.name}</strong>
                    <small>{scene.detail}</small>
                  </div>
                </button>
              ))}
            </div>
            <small className="wsHint">
              Tip: Bind any Key Light command to a Stream Deck key, mouse
              button, or MIDI knob to control brightness and warmth smoothly.
            </small>
          </section>
        </div>
      </aside>
    </main>
  );
}
