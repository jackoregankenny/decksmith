import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Bluetooth, Lightbulb, Mouse } from "lucide-react";
import { listen, send, type DeskPresence } from "./bridge";
import { dpiPresets, fader, lightCommands } from "./model";
import type { Accessories, MouseProfileInfo, Snapshot } from "./Widgets";

type Picker = { value: string; set: (value: string) => void };
export function LightAction({ value, set }: Picker) {
  const range = fader({ kind: "light", value });
  return (
    <>
      <select
        aria-label="Light command"
        value={value.split(":")[0]}
        onChange={(e) => {
          const cmd = e.target.value;
          set(
            cmd === "brightness"
              ? "brightness:50"
              : cmd === "temperature"
                ? "temperature:4500"
                : cmd,
          );
        }}
      >
        {Object.entries(lightCommands).map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
        <option value="brightness">Set brightness</option>
        <option value="temperature">Set color temperature</option>
      </select>
      {range && (
        <div className="row">
          <input
            aria-label={"Light " + range.label}
            type="range"
            min={range.min}
            max={range.max}
            value={value.slice(range.prefix.length)}
            onChange={(e) => set(range.prefix + e.target.value)}
          />
          <output style={{ whiteSpace: "nowrap" }}>
            {value.slice(range.prefix.length)}
            {range.unit}
          </output>
        </div>
      )}
    </>
  );
}
export function DpiAction({ value, set }: Picker) {
  const inputRef = useRef<HTMLInputElement>(null);
  const isPreset = dpiPresets.includes(value);
  return (
    <div className="row dpiActionRow">
      <select
        aria-label="Mouse sensitivity"
        value={isPreset ? value : "__custom__"}
        onChange={(e) => {
          if (e.target.value === "__custom__") {
            inputRef.current?.focus();
            inputRef.current?.select();
            return;
          }
          set(e.target.value);
        }}
      >
        {dpiPresets.map((n) => (
          <option key={n} value={n}>
            {n} DPI
          </option>
        ))}
        <option value="__custom__">
          {isPreset ? "Custom…" : `${value || "Custom"} DPI (custom)`}
        </option>
      </select>
      <div className="dpiActionCustom">
        <input
          ref={inputRef}
          aria-label="Custom mouse DPI"
          type="number"
          min={100}
          max={35000}
          step={50}
          value={value}
          placeholder="100–35000"
          onChange={(e) =>
            set(e.target.value.replace(/[^\d]/g, "").slice(0, 5))
          }
        />
        <span>DPI</span>
      </div>
    </div>
  );
}

type Device = "light" | "mouse";
type Operation =
  | "connect"
  | "apply"
  | "disconnect"
  | "profile"
  | "saveProfile"
  | "polling"
  | "smartShift"
  | "scrollInvert"
  | "thumbInvert"
  | "host"
  | "onboardMode"
  | "rgb"
  | "profileEnable";
type Feedback = { pending?: boolean; error?: string };
export function useAccessories(snapshot?: Snapshot) {
  const [values, update] = useState<Accessories>({});
  const [activeMouseId, setActiveMouseId] = useState<string | null>(null);
  const [desk, setDesk] = useState<DeskPresence | null>(null);
  const [feedback, report] = useState<Record<Device, Feedback>>({
    light: {},
    mouse: {},
  });
  useLayoutEffect(
    () =>
      listen((m) => {
        if (m.type === "desk") {
          setDesk(m.desk);
          if (m.desk.bluetooth?.length)
            update((old) => ({ ...old, bluetooth: m.desk.bluetooth }));
          return;
        }
        if (m.type !== "accessories") return;
        if (m.activeMouseId !== undefined) setActiveMouseId(m.activeMouseId ?? null);
        update({
          light: m.light,
          mouse: m.mouse,
          batteryHistory: m.batteryHistory,
          bluetooth: m.bluetooth,
        });
        if (m.completed || m.error)
          report((old) => ({ ...old, [m.device]: { error: m.error } }));
      }),
    [],
  );
  function request(device: Device, operation: Operation, value = "") {
    report((old) => ({ ...old, [device]: { pending: true } }));
    send("accessory", { device, operation, value });
  }
  function clearError(device?: Device) {
    report((old) =>
      device
        ? { ...old, [device]: { ...old[device], error: undefined } }
        : {
            light: { ...old.light, error: undefined },
            mouse: { ...old.mouse, error: undefined },
          },
    );
  }
  const data: Snapshot = {
    cpu: null,
    ram: null,
    volume: null,
    muted: null,
    micMuted: null,
    app: null,
    ...snapshot,
    ...values,
  };
  return { data, desk, activeMouseId, feedback, request, clearError };
}

function OnboardEditor({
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
    <div className="onboardEditor">
      <small>
        <strong>Profile {profile.index} stored DPI stages</strong> ({min}–
        {max.toLocaleString()} DPI, step {step})
      </small>
      <div className="stageGrid">
        {stages.map((val, i) => (
          <label key={i} className="stageField">
            <span>Stage {i + 1}</span>
            <input
              aria-label={`Stage ${i + 1} DPI`}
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
          <span>Default</span>
          <select
            aria-label="Default DPI stage"
            value={defaultIndex}
            onChange={(e) => setDefaultIndex(Number(e.target.value))}
          >
            {stages.map((v, i) => (
              <option key={i} value={i}>
                #{i + 1} ({v})
              </option>
            ))}
          </select>
        </label>
        <label className="compactField">
          <span>DPI-Shift</span>
          <select
            aria-label="DPI-Shift stage"
            value={shiftIndex}
            onChange={(e) => setShiftIndex(Number(e.target.value))}
          >
            {stages.map((v, i) => (
              <option key={i} value={i}>
                #{i + 1} ({v})
              </option>
            ))}
          </select>
        </label>
        {supportedRates.length > 0 && (
          <label className="compactField">
            <span>Polling</span>
            <select
              aria-label="Polling rate"
              value={rate}
              onChange={(e) => setRate(Number(e.target.value))}
            >
              {supportedRates.map((hz) => (
                <option key={hz} value={hz}>
                  {hz} Hz
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="row">
        <button
          className="soft"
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
          {pending ? "Saving to mouse…" : "Save to mouse memory"}
        </button>
      </div>
      <small>
        Saves directly into onboard profile {profile.index} with automatic local
        backup and CRC-16 readback verification. Buttons and lighting stay intact.
      </small>
    </div>
  );
}

export function DeviceTabs({
  children,
  state,
}: {
  children: ReactNode;
  state: ReturnType<typeof useAccessories>;
}) {
  const [show, toggle] = useState(false);
  const {
    data: { light, mouse, bluetooth },
    feedback,
    request,
  } = state;
  const [address, edit] = useState(light?.address ?? "");
  const [command, select] = useState("toggle");
  const [dpi, preset] = useState(String(mouse?.dpi ?? 1600));

  useEffect(() => {
    if (mouse?.dpi != null) preset(String(mouse.dpi));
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

  return (
    <>
      <div className="mode row deviceTabs">
        <button aria-pressed={!show} onClick={() => toggle(false)}>
          Inputs &amp; live actions
        </button>
        <button aria-pressed={show} onClick={() => toggle(true)}>
          Light &amp; mouse
        </button>
      </div>
      {!show ? (
        children
      ) : (
        <>
          <section className="deviceBlock">
            <div className="row">
              <Lightbulb /> Elgato Key Light <div className="spacer" />
              {light && (
                <button
                  disabled={feedback.light.pending}
                  onClick={() => request("light", "disconnect")}
                >
                  Disconnect
                </button>
              )}
            </div>
            {light ? (
              <>
                <small role="status">
                  {light.on ? "On" : "Off"} · {light.brightness}% ·{" "}
                  {light.kelvin} K · {light.address}
                </small>
                <LightAction value={command} set={select} />
                <button
                  className="soft"
                  disabled={feedback.light.pending}
                  onClick={() => request("light", "apply", command)}
                >
                  {feedback.light.pending ? "Applying…" : "Apply to light"}
                </button>
              </>
            ) : (
              <>
                <small>
                  Enter the light’s IP address on your Wi-Fi network.
                </small>
                <div className="row">
                  <input
                    aria-label="Key Light IP address"
                    placeholder="192.168.1.42"
                    value={address}
                    maxLength={15}
                    onChange={(e) => edit(e.target.value)}
                  />
                  <button
                    className="soft connectLight"
                    disabled={feedback.light.pending || !address.trim()}
                    onClick={() => request("light", "connect", address.trim())}
                  >
                    {feedback.light.pending ? "Connecting…" : "Connect"}
                  </button>
                </div>
              </>
            )}
            {feedback.light.error && (
              <small role="alert" className="error">
                {feedback.light.error}
              </small>
            )}
          </section>
          <section className="deviceBlock mouseBlock">
            <div className="row">
              <Mouse /> {mouse?.name || "Logitech & Razer mouse"}{" "}
              <div className="spacer" />
              {mouse && (
                <button
                  disabled={feedback.mouse.pending}
                  onClick={() => request("mouse", "disconnect")}
                >
                  Disconnect
                </button>
              )}
            </div>
            {mouse ? (
              <>
                <small role="status">
                  Battery{" "}
                  {mouse.battery == null
                    ? "unavailable"
                    : mouse.battery +
                      "%" +
                      (mouse.charging
                        ? " (charging)"
                        : details?.batteryLevel === "Critical" ||
                            details?.batteryLevel === "Low"
                          ? ` (${details.batteryLevel.toLowerCase()})`
                          : "")}{" "}
                  · {mouse.dpi == null ? "DPI unavailable" : mouse.dpi + " DPI"}
                  {details?.reportRateHz ? ` · ${details.reportRateHz} Hz` : ""}
                </small>
                {details && (
                  <small className="mouseMeta">
                    {details.transport}
                    {details.firmware ? ` · FW ${details.firmware}` : ""}
                    {details.mode ? ` · ${details.mode}` : ""}
                  </small>
                )}

                {mouse.canSetDpi ? (
                  <div className="dpiControls">
                    {activeProfile && activeProfile.dpiStages.length > 0 && (
                      <div className="pillRow" aria-label="Stored DPI stages">
                        {activeProfile.dpiStages.map((stage, idx) => (
                          <button
                            key={idx}
                            type="button"
                            className={
                              "stagePill" +
                              (mouse.dpi === stage ? " active" : "")
                            }
                            disabled={feedback.mouse.pending}
                            title={
                              idx === activeProfile.defaultDpiIndex
                                ? "Default stage"
                                : idx === activeProfile.shiftDpiIndex
                                  ? "DPI-Shift stage"
                                  : `Stage ${idx + 1}`
                            }
                            onClick={() =>
                              request("mouse", "apply", String(stage))
                            }
                          >
                            {stage}
                          </button>
                        ))}
                      </div>
                    )}
                    {details?.dpiList ? (
                      <div className="row">
                        <select
                          aria-label="Mouse sensitivity"
                          value={dpi}
                          onChange={(e) => preset(e.target.value)}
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
                          {feedback.mouse.pending ? "Applying…" : "Apply DPI"}
                        </button>
                      </div>
                    ) : (
                      <div className="row">
                        <input
                          aria-label="DPI slider"
                          type="range"
                          min={dpiMin}
                          max={sliderMax}
                          step={dpiStep}
                          value={Math.min(
                            sliderMax,
                            Math.max(dpiMin, parsedDpi || dpiMin),
                          )}
                          onChange={(e) => preset(e.target.value)}
                        />
                        <input
                          aria-label="Custom DPI"
                          className="dpiInput"
                          type="number"
                          min={dpiMin}
                          max={dpiMax}
                          step={dpiStep}
                          value={dpi}
                          onChange={(e) => preset(e.target.value)}
                        />
                        <button
                          className="soft"
                          disabled={feedback.mouse.pending || !dpiValid}
                          onClick={() => request("mouse", "apply", dpi)}
                        >
                          {feedback.mouse.pending ? "Applying…" : "Apply"}
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <small>
                    Read only. This mouse did not advertise adjustable DPI.
                  </small>
                )}

                {details && details.profiles.length > 0 && (
                  <div className="profileBar">
                    <small>
                      Onboard memory:{" "}
                      {details.profiles.filter((p) => p.enabled).length} of{" "}
                      {details.profileCount ?? details.profiles.length} profiles
                      enabled
                      {activeProfile
                        ? ` · ${activeProfile.dpiStages.length} DPI stages`
                        : ""}
                    </small>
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
                          P{p.index}
                          {p.enabled
                            ? p.reportRateHz
                              ? ` · ${p.reportRateHz}Hz`
                              : ""
                            : " (off)"}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {details && (
                  <details className="mouseInspector">
                    <summary>Inspect &amp; edit mouse memory</summary>
                    <div className="inspectorBody">
                      {details.features.length > 0 && (
                        <div>
                          <small>
                            <strong>Detected hardware features</strong>
                          </small>
                          <div className="chipRow">
                            {details.features.map((f) => (
                              <span key={f} className="chip">
                                {f}
                              </span>
                            ))}
                            {details.dpiMin != null &&
                              details.dpiMax != null && (
                                <span className="chip">
                                  {details.dpiMin}–
                                  {details.dpiMax.toLocaleString()} DPI (step{" "}
                                  {details.dpiStep})
                                </span>
                              )}
                            {details.buttonCount != null && (
                              <span className="chip">
                                {details.buttonCount}+ buttons
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {details.canEditOnboard &&
                        activeProfile &&
                        details.dpiMin != null &&
                        details.dpiMax != null &&
                        details.dpiStep != null && (
                          <OnboardEditor
                            profile={activeProfile}
                            min={details.dpiMin}
                            max={details.dpiMax}
                            step={details.dpiStep}
                            supportedRates={details.supportedReportRates}
                            pending={feedback.mouse.pending}
                            onSave={(payload) =>
                              request("mouse", "saveProfile", payload)
                            }
                          />
                        )}

                      {activeProfile && activeProfile.buttons.length > 0 && (
                        <div>
                          <small>
                            <strong>
                              Profile {activeProfile.index} button map
                            </strong>
                          </small>
                          <div className="chipRow">
                            {activeProfile.buttons.map((b) => (
                              <span key={b} className="chip">
                                {b}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {activeProfile &&
                        activeProfile.shiftButtons.length > 0 && (
                          <div>
                            <small>
                              <strong>G-Shift layer</strong>
                            </small>
                            <div className="chipRow">
                              {activeProfile.shiftButtons.map((b) => (
                                <span key={b} className="chip">
                                  {b}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                    </div>
                  </details>
                )}
              </>
            ) : (
              <>
                <small>
                  Inspect battery, live DPI, polling rate, SmartShift, Easy-Switch
                  and onboard profiles for Logitech (G HUB / Options+) and Razer
                  (Synapse) mice without vendor bloatware.
                </small>
                <button
                  className="soft connectMouse"
                  disabled={feedback.mouse.pending}
                  onClick={() => request("mouse", "connect")}
                >
                  {feedback.mouse.pending ? "Connecting…" : "Connect mouse"}
                </button>
              </>
            )}
            {feedback.mouse.error && (
              <small role="alert" className="error">
                {feedback.mouse.error}
              </small>
            )}
          </section>
          {bluetooth && bluetooth.length > 0 && (
            <section className="deviceBlock">
              <div className="row">
                <Bluetooth /> Bluetooth batteries
              </div>
              <div className="chipRow">
                {bluetooth.map((b) => (
                  <span key={b.name} className="chip">
                    {b.name}: {b.battery}%
                  </span>
                ))}
              </div>
            </section>
          )}
          <small>
            Connections last until you quit. Connecting or disconnecting pauses
            live actions. Apply changes the device immediately, even in preview.
          </small>
        </>
      )}
    </>
  );
}
