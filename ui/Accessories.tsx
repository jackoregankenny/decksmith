import { useLayoutEffect, useState, type ReactNode } from "react";
import { Lightbulb, Mouse } from "lucide-react";
import { listen, send } from "./bridge";
import { dpiPresets, fader, lightCommands } from "./model";
import type { Accessories, Snapshot } from "./Widgets";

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
  return (
    <select
      aria-label="Mouse sensitivity"
      value={value}
      onChange={(e) => set(e.target.value)}
    >
      {dpiPresets.map((n) => (
        <option key={n} value={n}>
          {n} DPI
        </option>
      ))}
    </select>
  );
}

type Device = keyof Accessories;
type Feedback = { pending?: boolean; error?: string };
export function useAccessories(snapshot?: Snapshot) {
  const [values, update] = useState<Accessories>({});
  const [feedback, report] = useState<Record<Device, Feedback>>({
    light: {},
    mouse: {},
  });
  useLayoutEffect(
    () =>
      listen((m) => {
        if (m.type !== "accessories") return;
        update({ light: m.light, mouse: m.mouse });
        if (m.completed || m.error)
          report((old) => ({ ...old, [m.device]: { error: m.error } }));
      }),
    [],
  );
  function request(
    device: Device,
    operation: "connect" | "apply" | "disconnect",
    value = "",
  ) {
    report((old) => ({ ...old, [device]: { pending: true } }));
    send("accessory", { device, operation, value });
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
  return { data, feedback, request };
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
    data: { light, mouse },
    feedback,
    request,
  } = state;
  const [address, edit] = useState(light?.address ?? "");
  const [command, select] = useState("toggle");
  const [dpi, preset] = useState("800");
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
          <section className="deviceBlock">
            <div className="row">
              <Mouse /> G502 X LIGHTSPEED <div className="spacer" />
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
                  {mouse.battery == null ? "unavailable" : mouse.battery + "%"}{" "}
                  · {mouse.dpi == null ? "DPI unavailable" : mouse.dpi + " DPI"}
                </small>
                {mouse.canSetDpi ? (
                  <div className="row">
                    <DpiAction value={dpi} set={preset} />
                    <button
                      className="soft"
                      disabled={feedback.mouse.pending}
                      onClick={() => request("mouse", "apply", dpi)}
                    >
                      {feedback.mouse.pending ? "Applying…" : "Apply DPI"}
                    </button>
                  </div>
                ) : (
                  <small>
                    Read only. DPI changes require a supported mouse in host
                    mode.
                  </small>
                )}
              </>
            ) : (
              <>
                <small>
                  Experimental · Check battery and DPI over USB or the receiver.
                  To map mouse buttons, use Controllers under Inputs.
                </small>
                <button
                  className="soft connectMouse"
                  disabled={feedback.mouse.pending}
                  onClick={() => request("mouse", "connect")}
                >
                  {feedback.mouse.pending ? "Connecting…" : "Connect G502 X"}
                </button>
              </>
            )}
            {feedback.mouse.error && (
              <small role="alert" className="error">
                {feedback.mouse.error}
              </small>
            )}
          </section>
          <small>
            Connections last until you quit. Connecting or disconnecting pauses
            live actions. Apply changes the device immediately, even in preview.
          </small>
        </>
      )}
    </>
  );
}
