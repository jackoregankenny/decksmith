import { randomBytes } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
  statSync,
} from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { configSchema } from "./dist/model.mjs";

const newId = () => randomBytes(16).toString("hex");
const isId = (value) =>
  typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
const isPath = (value) =>
  typeof value === "string" &&
  value.startsWith("/") &&
  !value.startsWith("//") &&
  value.length <= 4096 &&
  !/[\x00-\x1f]/.test(value);
const isApp = (path) => /\.app$/i.test(path);

function read(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

function save(path, data) {
  const content = JSON.stringify(data);
  if (content.length > 2_000_000)
    throw Error("Local data exceeds the size limit.");
  const temp = path + "." + newId();
  writeFileSync(temp, content, { flag: "wx", mode: 0o600 });
  renameSync(temp, path);
}

export function dockPaths(output) {
  const paths = [];
  for (const [, url] of output.matchAll(
    /"?_CFURLString"?\s*=\s*"(file:[^"\r\n]+)"/g,
  )) {
    try {
      const path = fileURLToPath(url, { windows: false }).replace(/\/+$/, "");
      if (isPath(path) && isApp(path)) paths.push(path);
    } catch {
      /* Ignore unsupported and nonlocal Dock entries. */
    }
  }
  return paths;
}

export function runningPaths(output) {
  const paths = [];
  for (const line of output.split("\n")) {
    const match = line.trim().match(/^(\/.*?\.app)\/Contents\/MacOS\/[^/]+$/i);
    if (!match || !isPath(match[1]) || /\.app\//i.test(match[1])) continue;
    if (match[1].includes("/Library/") && !match[1].endsWith("/Finder.app"))
      continue;
    paths.push(match[1]);
  }
  return paths;
}

function description(path, stat = statSync) {
  if (!isPath(path)) throw Error("Drop a local Finder item or use Browse.");
  const info = stat(path);
  if (!info.isDirectory() && !info.isFile())
    throw Error("Choose a regular file or directory.");
  const kind = info.isFile() ? "file" : isApp(path) ? "app" : "folder";
  const name = posix.basename(path) || "/";
  return {
    name: kind === "app" ? name.slice(0, -4) || name : name,
    kind,
    path,
  };
}

export class Simulator {
  #shelf = new Map();
  #targets;
  constructor(directory, services) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.pages = join(directory, "pages.json");
    this.records = join(directory, "targets.json");
    this.services = services;
  }

  #init() {
    const pages = read(this.pages, null);
    const entries = read(this.records, []);
    if (
      !Array.isArray(entries) ||
      entries.some((t) => !isId(t?.id) || !isPath(t.path))
    )
      throw Error("Invalid local target registry.");
    const data =
      pages === null ? null : JSON.stringify(configSchema.parse(pages));
    this.#targets = new Map(entries.map((t) => [t.id, t.path]));
    return { type: "load", smoke: false, data };
  }

  async #refresh() {
    const { pinned, running } = await this.services.apps();
    const paths = new Map();
    for (const path of dockPaths(pinned)) paths.set(path, "pinned");
    for (const path of runningPaths(running))
      if (!paths.has(path)) paths.set(path, "running");
    const shelf = new Map();
    const items = [];
    for (const [path, source] of paths) {
      if (items.length >= 80) break;
      try {
        const target = description(path, this.services.stat);
        if (target.kind !== "app") continue;
        const id = newId();
        items.push({
          id,
          name: target.name,
          source,
          icon: await this.services.icon(path),
        });
        shelf.set(id, path);
      } catch {
        /* Stale pins and inaccessible apps are omitted. */
      }
    }
    this.#shelf = shelf;
    return { type: "shelf", items };
  }

  async #resolve(paths, request) {
    const errors = [],
      items = [];
    const next = new Map(this.#targets);
    const idsByPath = new Map(Array.from(next, ([id, path]) => [path, id]));
    for (const path of paths) {
      try {
        if (!isPath(path))
          throw Error("Drop a local Finder item or use Browse.");
        const canonical = posix.normalize(path).replace(/\/+$/, "") || "/";
        const target = description(canonical, this.services.stat);
        const id = idsByPath.get(canonical) ?? newId();
        idsByPath.set(canonical, id);
        next.set(id, canonical);
        items.push({ ...target, id });
      } catch (error) {
        errors.push(error.message);
      }
    }
    if (next.size !== this.#targets.size) {
      save(
        this.records,
        Array.from(next, ([id, path]) => ({ id, path })),
      );
      this.#targets = next;
    }
    for (const item of items) item.icon = await this.services.icon(item.path);
    return { type: "targets", request, items, errors };
  }

  // 'files' comes only from the isolated preload's native File conversion.
  // Renderer message fields never supply paths. No execute/arm command exists.
  async receive(msg, files) {
    const type = msg?.type;
    const request = msg?.request;
    try {
      if (type === "init") return this.#init();
      if (!this.#targets) return;
      if (type === "save") {
        save(this.pages, configSchema.parse(msg.config));
        return { type: "saved" };
      }
      if (type === "shelf") return await this.#refresh();
      if (type === "lookup") {
        if (
          !Array.isArray(msg.ids) ||
          msg.ids.length > 2700 ||
          !msg.ids.every(isId)
        )
          return;
        const paths = Array.from(new Set(msg.ids), (id) =>
          this.#targets.get(id),
        ).filter(Boolean);
        return await this.#resolve(paths);
      }
      if (typeof request !== "string" || !/^[a-f0-9-]{36}$/.test(request))
        return;
      let paths;
      if (type === "drop") {
        if (!Array.isArray(files) || !files.length)
          throw Error("Drop a Finder item or use Browse.");
        paths = files;
      } else if (type === "browse" && typeof msg.folder === "boolean") {
        paths = await this.services.browse(msg.folder);
      } else if (type === "fromShelf") {
        if (!isId(msg.id) || !this.#shelf.has(msg.id))
          throw Error("Refresh the app list and try again.");
        paths = [this.#shelf.get(msg.id)];
      } else return;
      if (paths.length > 15) throw Error("Choose up to 15 items at a time.");
      return await this.#resolve(paths, request);
    } catch (error) {
      if (type === "save" || type === "init")
        return {
          type: "storageError",
          error:
            "Cannot read or save local Decksmith data. Check pages.json and targets.json.",
        };
      if (type === "shelf")
        return {
          type: "shelf",
          items: [],
          error: "Cannot read the Dock. Use Finder or Browse.",
        };
      return { type: "targets", request, items: [], errors: [error.message] };
    }
  }
}
