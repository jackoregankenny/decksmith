const { contextBridge, ipcRenderer, webUtils } = require("electron");
const listeners = new Set();

function publish(data) {
  for (const listener of [...listeners]) listener({ data });
}

ipcRenderer.on("decksmith:reply", (_event, data) => publish(data));

contextBridge.exposeInMainWorld("decksmithMac", {
  addEventListener(type, listener) {
    if (type !== "message" || typeof listener !== "function") return;
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  removeEventListener(type, listener) {
    if (type === "message") listeners.delete(listener);
  },
  postMessage(msg) {
    if (
      ["init", "save", "lookup", "shelf", "browse", "fromShelf"].includes(
        msg?.type,
      )
    )
      ipcRenderer.send("decksmith:request", msg);
  },
  postMessageWithAdditionalObjects(msg, files) {
    if (msg?.type !== "drop" || !Array.isArray(files)) return;
    const request = msg.request;
    let paths = [];
    try {
      paths = files.slice(0, 16).map((file) => webUtils.getPathForFile(file));
    } catch {
      /* Tell the editor the drag did not carry a real File. */
    }
    ipcRenderer.send("decksmith:request", { type: "drop", request }, paths);
  },
});
