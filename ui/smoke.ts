import { listen, send } from "./bridge";
const pause = (ms = 70) => new Promise((r) => setTimeout(r, ms));
function find(selector: string) {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) throw Error("Missing " + selector);
  return el;
}
async function click(selector: string) {
  find(selector).click();
  await pause();
}
// Native replies can arrive later than the next React render on a busy host.
async function until(ready: () => boolean, message: string) {
  const deadline = performance.now() + 4500;
  while (!ready()) {
    if (performance.now() > deadline) throw Error(message);
    await pause(40);
  }
}
async function capture(name: string) {
  await new Promise<void>((resolve) => {
    const stop = listen((m) => {
      if (m.type === "captured") {
        stop();
        resolve();
      }
    });
    send("capture", { name });
  });
}
export async function run(scenario?: string) {
  try {
    if (scenario) {
      if (scenario === "desk") {
        await click('[data-ws="desk"]');
        await until(
          () => document.body.textContent.includes("G502 X PLUS"),
          "Desk hub missing live mouse card",
        );
        await until(
          () => document.body.textContent.includes("4200 K"),
          "Desk hub missing live light card",
        );
        await pause(140);
        await capture("scenario-desk");
        await click("[data-theme-toggle]");
        await until(
          () => document.documentElement.dataset.theme === "dark",
          "Dark studio theme toggle failed",
        );
        await pause(140);
        await capture("scenario-desk-dark");
        await click('[data-ws="lights"]');
        await until(
          () => document.body.textContent.includes("Quick presets"),
          "Dark Lights Studio missing presets",
        );
        await pause(140);
        await capture("scenario-lights-dark");
        send("done", { error: "" });
        return;
      }
      if (scenario === "ulanzi" || scenario === "mirajazz" || scenario === "presets") {
        await until(
          () =>
            find('[data-ws="deck"]').getAttribute("aria-selected") === "true",
          "Deck scenario did not stay on Deck workspace for " + scenario,
        );
        if (scenario === "ulanzi") {
          await until(
            () => !!document.querySelector('[data-deck-model="ulanzi-d200x"]'),
            "Ulanzi D200X deck layout did not load",
          );
          await click('[data-dial-inc="d1"]');
          await click('[data-dial-press="d2"]');
          await until(
            () => find(".entries").textContent.includes("Timeline"),
            "Dial press did not log in activity",
          );
          await pause(120);
          await capture("scenario-ulanzi");
        } else if (scenario === "mirajazz") {
          await until(
            () => !!document.querySelector('[data-deck-model="mirajazz-akp03"]'),
            "Mirajazz AKP03 deck layout did not load",
          );
          await click('[data-dial-inc="k1"]');
          await click('[data-side-btn="m2"]');
          await until(
            () => find(".entries").textContent.includes("M2"),
            "Side button did not log in activity",
          );
          await pause(120);
          await capture("scenario-mirajazz");
        } else if (scenario === "presets") {
          await click(".newPage");
          await until(
            () => !!document.querySelector('[data-preset="video-editing"]'),
            "Premade starter templates missing",
          );
          await pause(120);
          await capture("scenario-presets");
          await click('[data-preset="video-editing"]');
          await until(
            () => find("nav h1").textContent === "Video Editing",
            "Video Editing preset page was not created",
          );
          await capture("scenario-presets-applied");
        }
        send("done", { error: "" });
        return;
      }
      await until(
        () =>
          find('[data-ws="mouse"]').getAttribute("aria-selected") === "true",
        "Adaptive startup did not land on Mouse workspace for " + scenario,
      );
      if (scenario === "razer") {
        await until(
          () => document.body.textContent.includes("Razer Viper V3 Pro"),
          "Razer mouse missing",
        );
        await until(
          () => document.body.textContent.includes("4000 Hz"),
          "Razer polling missing",
        );
        await capture("scenario-razer");
      } else if (scenario === "mx") {
        await until(
          () => document.body.textContent.includes("MX Master 3S"),
          "MX Master missing",
        );
        await until(
          () => document.body.textContent.includes("SmartShift"),
          "SmartShift controls missing",
        );
        await capture("scenario-mx");
      } else if (scenario === "multi") {
        await until(
          () => document.body.textContent.includes("3 mice detected"),
          "Multi-mouse strip missing",
        );
        await click('[data-mouse-pick="razer:00C1:sim01"]');
        await until(
          () => document.body.textContent.includes("Razer Viper V3 Pro"),
          "Switching to Razer failed",
        );
        await click('[data-mouse-pick="logi:B034:sim02"]');
        await until(
          () => document.body.textContent.includes("MX Master 3S"),
          "Switching to MX Master failed",
        );
        await capture("scenario-multi");
      }
      send("done", { error: "" });
      return;
    }
    for (let i = 0; i < 100 && document.body.dataset.frames !== "15"; i++)
      await pause();
    if (document.body.dataset.frames !== "15")
      throw Error("Key rendering failed");
    await pause(200);
    await capture("editor");
    await click("footer button");
    if (!find(".entries").textContent.includes("Win+Shift+S"))
      throw Error("No shortcut preview");
    await click('[data-key="4"]');
    await click("footer button");
    if (!find(".entries").textContent.includes("Launch Notepad"))
      throw Error("Missing sequence");
    await click('[aria-label="Choose icon"]');
    await click('.icons [title="Star"]');
    await click(".swatches button:nth-child(3)");
    const label = find('[aria-label="Label"]') as HTMLInputElement;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(label, "Writing");
    label.dispatchEvent(new Event("input", { bubbles: true }));
    await pause();
    if (find('[data-key="4"]').textContent !== "Writing")
      throw Error("Label mismatch");
    const dataTransfer = new DataTransfer();
    for (const [event, i] of [
      ["dragstart", 4],
      ["dragover", 14],
      ["drop", 14],
      ["dragend", 4],
    ] as const) {
      find('[data-key="' + i + '"]').dispatchEvent(
        new DragEvent(event, { dataTransfer, bubbles: true, cancelable: true }),
      );
      await pause();
    }
    if (find('[data-key="14"]').textContent !== "Writing")
      throw Error("Drop failed");
    await click(".mode button:last-child");
    await click('[data-key="9"]');
    if (find(".tabs [aria-pressed=true]").textContent !== "Media")
      throw Error("Switch failed");
    await click(".mode button:first-child");
    await click('[data-key="3"]');
    await click(".binding > button:last-child");
    if (!find(".entries").textContent.includes("76%"))
      throw Error("CC mapping failed");
    await click(".activity button");
    await pause(100);
    await capture("activity");
    await click(".activity button");
    await click(".tabs button:first-child");
    await click(".tabs button:nth-child(3)");
    await click(".panelTabs button:last-child");
    for (let i = 0; i < 30 && !document.querySelector(".appItem"); i++)
      await pause();
    const app = new DataTransfer();
    find(".appItem").dispatchEvent(
      new DragEvent("dragstart", {
        dataTransfer: app,
        bubbles: true,
        cancelable: true,
      }),
    );
    await pause();
    find('[data-key="6"]').dispatchEvent(
      new DragEvent("dragover", {
        dataTransfer: app,
        bubbles: true,
        cancelable: true,
      }),
    );
    await pause();
    if (!find(".dragPreview").textContent.includes("Decksmith"))
      throw Error("Missing drag preview");
    find('[data-key="6"]').dispatchEvent(
      new DragEvent("drop", {
        dataTransfer: app,
        bubbles: true,
        cancelable: true,
      }),
    );
    for (
      let i = 0;
      i < 30 && !find('[data-key="6"]').textContent.includes("Decksmith");
      i++
    )
      await pause();
    if (!find('[data-key="6"]').textContent.includes("Decksmith"))
      throw Error(
        "App drop failed " + document.querySelector(".toast")?.textContent,
      );
    const input = document.createElement("input");
    input.type = "file";
    input.id = "test-files";
    input.multiple = true;
    input.hidden = true;
    document.body.append(input);
    send("fixture");
    for (let i = 0; i < 50 && !input.files?.length; i++) await pause();
    if (!input.files || input.files.length !== 2)
      throw Error("Missing native file fixtures");
    const files = new DataTransfer();
    for (const file of input.files) files.items.add(file);
    find('[data-key="7"]').dispatchEvent(
      new DragEvent("drop", {
        dataTransfer: files,
        bubbles: true,
        cancelable: true,
      }),
    );
    for (
      let i = 0;
      i < 40 && !find('[data-key="8"]').textContent.includes("Projects");
      i++
    )
      await pause();
    if (
      !find('[data-key="7"]').textContent.includes("Ideas") ||
      !find('[data-key="8"]').textContent.includes("Projects")
    )
      throw Error(
        "Native multi-drop failed " +
          document.querySelector(".toast")?.textContent,
      );
    await pause(300);
    await capture("apps");
    await click(".undoDrop button");
    if (find('[data-key="7"]').textContent.includes("Ideas"))
      throw Error("Undo failed");
    const link = new DataTransfer();
    link.setData("text/uri-list", "https://example.org/docs");
    const linkDrop = () =>
      find('[data-key="6"]').dispatchEvent(
        new DragEvent("drop", {
          dataTransfer: link,
          bubbles: true,
          cancelable: true,
        }),
      );
    linkDrop();
    await pause();
    await click(".replacement button:last-child");
    if (!find('[data-key="6"]').textContent.includes("Decksmith"))
      throw Error("Cancel overwrote the app");
    linkDrop();
    await pause();
    await click(".replacement .soft");
    if (!find('[data-key="7"]').textContent.includes("example.org"))
      throw Error("Empty key placement failed");
    await click('[data-key="6"]');
    await click("footer button");
    if (!find(".entries").textContent.includes("Decksmith.exe"))
      throw Error("App preview failed");
    await click(".tabs button:first-child");
    await click(".controllerToggle");
    if (document.querySelectorAll(".controlStrip [data-pedal]").length !== 3)
      throw Error("Pedals must start in Simple view");
    const pedal = async (id: string, down: boolean) => {
      find('[data-pedal="' + id + '"]').dispatchEvent(
        new KeyboardEvent(down ? "keydown" : "keyup", {
          bubbles: true,
          key: " ",
          code: "Space",
          cancelable: true,
        }),
      );
      await pause(125);
    };
    await pedal("left", true);
    await pedal("left", false);
    if (!find(".entries").textContent.includes("Play / pause"))
      throw Error("Pedal preview failed");
    await capture("controls");
    await click('[data-view="device"]');
    find(".pedalBase");
    await pedal("center", true);
    if (find("h1").textContent !== "Media")
      throw Error("Layer did not activate");
    await capture("pedals");
    await pedal("center", false);
    if (find("h1").textContent !== "Everyday")
      throw Error("Layer did not restore");
    const linkKey = new DataTransfer();
    for (const [type, selector] of [
      ["dragstart", '[data-key="7"]'],
      ["drop", '[data-pedal="right"]'],
      ["dragend", '[data-key="7"]'],
    ] as const) {
      find(selector).dispatchEvent(
        new DragEvent(type, {
          dataTransfer: linkKey,
          bubbles: true,
          cancelable: true,
        }),
      );
      await pause();
    }
    await click(".saveMap");
    await pedal("right", true);
    await pedal("right", false);
    if (!find(".entries").textContent.includes("Next track"))
      throw Error("Pedal reassign failed");
    const choose = async (selector: string, value: string) => {
      const el = find(selector) as HTMLSelectElement;
      el.value = value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
      await pause();
    };
    await choose('[aria-label="Input source"]', "macropad");
    if (document.querySelectorAll(".controlStrip [data-pad]").length !== 6)
      throw Error("Each controller needs its own view");
    const surface = find(".deck").getBoundingClientRect();
    if (
      !document
        .elementFromPoint(
          surface.x + surface.width / 2,
          surface.y + surface.height / 2,
        )
        ?.closest(".deck")
    )
      throw Error("A controller obscures the deck");
    if (
      getComputedStyle(find('[data-pad="click"]'), "::before").content !==
      "none"
    )
      throw Error("Dial illustration visible in Simple view");
    await click('[data-pad="key2"]');
    if (!find(".entries").textContent.includes("Play / pause"))
      throw Error("Macropad key failed");
    await click('[data-pad="click"]');
    if (!find(".entries").textContent.includes("Mute"))
      throw Error("Dial click failed");
    find('[data-pad="click"]').dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, deltaY: 100 }),
    );
    await until(
      () => find(".entries").textContent.includes("Volume down"),
      "Wheel failed",
    );
    await click('[data-pad="right"]');
    if (!find(".entries").textContent.includes("Volume up"))
      throw Error("Dial turn failed");
    await capture("simple");
    await click('[data-view="device"]');
    find(".macroPad");
    await capture("macropad");
    await click('[data-view="simple"]');
    find(".controlStrip");
    await choose('[aria-label="Input source"]', "virtual");
    find(".pedalBase");
    await choose('[aria-label="Input source"]', "macropad");
    find(".controlStrip");
    await click(".scanControls");
    await until(
      () => !!document.querySelector('.controls option[value="fixture"]'),
      "No scan response",
    );
    await choose('[aria-label="Input source"]', "fixture");
    await click(".connectController");
    await until(
      () => find(".connectController").textContent === "Disconnect",
      "Connection failed",
    );
    await click(".addMap");
    send("testEdge", { down: true });
    send("testEdge", { down: false });
    await pause();
    if ((find('[aria-label="Control"]') as HTMLSelectElement).value)
      throw Error("Unrequested key capture");
    await click(".learnControl");
    if (!find(".learning")) throw Error("Controller learn did not start");
    send("testEdge", { down: true });
    await pause();
    send("testEdge", { down: false });
    await pause();
    await until(
      () =>
        (find('[aria-label="Control"]') as HTMLSelectElement).value ===
        "sc-0064",
      "Learn failed",
    );
    await click('[data-key="5"]');
    await click(".saveMap");
    send("testEdge", { down: true });
    await pause();
    send("testEdge", { down: false });
    await pause();
    await until(
      () => find(".entries").textContent.includes("Previous track"),
      "Learned preview failed",
    );
    await click(".connectController");
    await until(
      () => find(".connectController").textContent === "Connect in preview",
      "Disconnect failed",
    );
    await choose('[aria-label="Input source"]', "fixture-mouse");
    await click(".connectController");
    await until(
      () => find(".connectController").textContent === "Disconnect",
      "Mouse connection failed",
    );
    if (document.querySelectorAll(".controlStrip [data-pedal]").length !== 7)
      throw Error("Mouse controls missing");
    await click(".addMap");
    await choose('[aria-label="Gesture"]', "hold");
    await click(".learnControl");
    send("testEdge", { down: true });
    await until(
      () =>
        (find('[aria-label="Control"]') as HTMLSelectElement).value ===
        "wheel-up",
      "Mouse wheel learn failed",
    );
    const gesture = find('[aria-label="Gesture"]') as HTMLSelectElement;
    if (!gesture.disabled || gesture.value !== "press")
      throw Error("Wheel gestures must use Press");
    await click('[aria-label="Follow active page"]');
    await click('[data-key="2"]');
    await click(".saveMap");
    send("testEdge", { down: true });
    await until(
      () => find(".entries").textContent.includes("Win+S"),
      "Mouse action preview failed",
    );
    await choose(".pageJump", "media");
    send("testEdge", { down: true });
    await until(
      () => find(".entries").textContent.includes("Volume up"),
      "Wheel did not follow the active page",
    );
    await choose(".pageJump", "everyday");
    await click(".connectController");
    await until(
      () => find(".connectController").textContent === "Connect in preview",
      "Mouse disconnect failed",
    );
    await choose('[aria-label="Input source"]', "fixture-pad");
    await click(".connectController");
    await until(
      () => !!document.querySelector(".setupPad"),
      "No setup available",
    );
    await click(".setupPad");
    const turn = async (slot: number) => {
      send("testEdge", { slot, down: true });
      send("testEdge", { slot, down: false });
      await pause();
    };
    for (let i = 0; i < 6; i++) {
      await click('[data-learn="' + i + '"]');
      await turn(i);
      await until(
        () =>
          find(".padSetup").textContent.includes("F" + (13 + i)) &&
          find('[data-learn="' + i + '"]').textContent === "Redo",
        "Pad input missing " + i,
      );
      if (i === 3) await capture("padsetup");
    }
    await click(".copyPad input");
    await click(".savePad");
    await turn(4);
    await until(
      () => find(".entries").textContent.includes("Volume down"),
      "Learned left turn failed",
    );
    await turn(5);
    await until(
      () => find(".entries").textContent.includes("Volume up"),
      "Learned right turn failed",
    );
    await click(".connectController");
    await click(".controllerToggle");
    await click(".tabs button:nth-child(4)");
    await until(
      () => find('[data-key="1"]').textContent.includes("32%"),
      "No CPU meter",
    );
    await click('[data-key="4"]');
    await choose('[aria-label="Live display"]', "status");
    await until(
      () => find('[data-key="4"]').textContent.includes("5 min"),
      "Status file did not reach the key",
    );
    await choose('[aria-label="Live display"]', "mic");
    await click('[data-key="0"]');
    await capture("system");
    await click(".deviceName");
    await click(".deviceTabs button:last-child");
    const address = find('[aria-label="Key Light IP address"]');
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(address, "192.168.1.42");
    address.dispatchEvent(new Event("input", { bubbles: true }));
    await pause();
    await click(".connectLight");
    await until(
      () => find("dialog").textContent.includes("4500 K"),
      "No Key Light readback",
    );
    await click(".connectMouse");
    await until(
      () => find("dialog").textContent.includes("1200 DPI"),
      "No mouse readback",
    );
    await capture("accessories");
    await click('[title="Close"]');
    await click('[data-key="5"]');
    await choose('[aria-label="Live display"]', "battery");
    await until(
      () => find('[data-key="5"]').textContent.includes("82%"),
      "Mouse battery missing",
    );
    await choose('[aria-label="Action 1"]', "dpi");
    await choose('[aria-label="Mouse sensitivity"]', "1600");
    await click("footer button");
    if (!find(".entries").textContent.includes("1600 DPI"))
      throw Error("DPI preview missing");
    await choose('[aria-label="Live display"]', "light");
    await until(
      () => find('[data-key="5"]').textContent.includes("65%"),
      "No light readback",
    );
    await choose('[aria-label="Action 1"]', "light");
    await choose('[aria-label="Light command"]', "brightness");
    await click("footer button");
    if (!find(".entries").textContent.includes("Set brightness to 50%"))
      throw Error("Missing light preview");
    await click(".tabs button:first-child");
    await click('[aria-label="Automatic pages"]');
    const appName = find("input[placeholder='Code.exe']") as HTMLInputElement;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(appName, "Code.exe");
    appName.dispatchEvent(new Event("input", { bubbles: true }));
    await pause();
    await choose(".appProfiles select", "work");
    await click(".appProfiles form button");
    if (!find(".appProfiles").textContent.includes("Code.exe"))
      throw Error("Rule was not added");
    await click(".profilesToggle input");
    await until(() => find("h1").textContent === "Work", "Auto page failed");
    await click(".profilesToggle input");
    if (find("h1").textContent !== "Everyday")
      throw Error("Auto page restore failed");
    await click('[title="Close"]');
    await click('[data-ws="mouse"]');
    await until(
      () => document.body.textContent.includes("Onboard profiles"),
      "Mouse workspace missing onboard profiles",
    );
    await capture("mouse");
    await click('[data-ws="lights"]');
    await until(
      () => document.body.textContent.includes("Quick presets"),
      "Lights workspace missing presets",
    );
    await capture("lights");
    await click('[data-ws="deck"]');
    send("compact");
    await pause(450);
    await capture("compact");
    const grid = find(".deck").getBoundingClientRect();
    if (
      grid.bottom > find(".shelf").getBoundingClientRect().top ||
      grid.top < find("nav").getBoundingClientRect().bottom
    )
      throw Error("Compact deck overflow");
    send("done", { error: "" });
  } catch (e) {
    send("done", { error: String(e) });
  }
}
