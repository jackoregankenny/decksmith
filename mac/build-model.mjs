// Keep the host and renderer on the exact same configuration contract.
// Strip just our own model, using the development Node runtime, not Electron.
import { stripTypeScriptTypes } from "node:module";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
const source = readFileSync(new URL("../ui/model.ts", import.meta.url), "utf8");
mkdirSync(new URL("./dist/", import.meta.url), { recursive: true });
writeFileSync(
  new URL("./dist/model.mjs", import.meta.url),
  stripTypeScriptTypes(source),
);
