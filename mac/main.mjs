import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  net,
  protocol,
  session,
} from "electron";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { Simulator } from "./host.mjs";

const entry = "decksmith://editor/index.html";
const run = promisify(execFile);

async function apps() {
  // Fixed, read-only commands. No shell, app launches or preference updates.
  const options = { timeout: 2500, maxBuffer: 2_000_000 };
  const [dock, processes] = await Promise.allSettled([
    run(
      "/usr/bin/defaults",
      ["read", "com.apple.dock", "persistent-apps"],
      options,
    ),
    run(
      "/bin/ps",
      ["-ww", "-U", String(process.getuid()), "-o", "comm="],
      options,
    ),
  ]);
  if (dock.status === "rejected" && processes.status === "rejected")
    throw Error("No app list.");
  return {
    pinned: dock.value?.stdout ?? "",
    running: processes.value?.stdout ?? "",
  };
}

async function icon(path) {
  try {
    const native = await app.getFileIcon(path, { size: "normal" });
    return native.isEmpty() ? null : native.toDataURL();
  } catch {
    return null;
  }
}

async function start() {
  await app.whenReady();
  protocol.handle("decksmith", (request) => {
    const { host, pathname } = new URL(request.url);
    if (
      host !== "editor" ||
      !/^\/(?:index\.html|assets\/[\w.-]+\.(?:js|css|woff2))$/.test(pathname)
    )
      return new Response("Unknown asset", { status: 404 });
    return net.fetch(new URL("../dist" + pathname, import.meta.url).href);
  });
  session.defaultSession.setPermissionRequestHandler(
    (_contents, _perm, answer) => answer(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
  const window = new BrowserWindow({
    width: 1280,
    height: 850,
    minWidth: 940,
    minHeight: 650,
    backgroundColor: "#f5f4f2",
    title: "Decksmith",
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      preload: fileURLToPath(new URL("./preload.cjs", import.meta.url)),
    },
  });
  const contents = window.webContents;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-frame-navigate", (event) => event.preventDefault());

  async function browse(folder) {
    const result = await dialog.showOpenDialog(window, {
      title: folder ? "Choose a folder" : "Choose apps or files",
      properties: folder ? ["openDirectory"] : ["openFile", "multiSelections"],
    });
    return result.canceled ? [] : result.filePaths;
  }
  const host = new Simulator(app.getPath("userData"), { apps, icon, browse });
  ipcMain.on("decksmith:request", async (event, msg, files) => {
    if (
      contents.isDestroyed() ||
      event.sender !== contents ||
      event.senderFrame !== contents.mainFrame ||
      event.senderFrame.url !== entry
    )
      return;
    const reply = await host.receive(msg, files);
    if (reply && !contents.isDestroyed() && contents.getURL() === entry)
      contents.send("decksmith:reply", reply);
  });
  await window.loadURL(entry);
}

if (process.platform !== "darwin" || !app.requestSingleInstanceLock())
  app.quit();
else {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: "decksmith",
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
      },
    },
  ]);
  app.on("window-all-closed", () => app.quit());
  app.on("second-instance", () => BrowserWindow.getAllWindows()[0]?.show());
  start().catch((error) => {
    console.error(error);
    app.quit();
  });
}
