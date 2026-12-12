import { defineConfig } from "vite";
import shared from "../vite.config.ts";

// Serve the same screenshots in development as in the built site.
export default defineConfig({ ...shared, publicDir: "../assets" });
