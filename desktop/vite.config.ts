// Vite configuration tuned for Tauri development:
// fixed port (tauri.conf.json points at it), no clearing of Rust logs,
// and env prefixes for both Vite and Tauri variables.
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// The monorepo's shared, framework-agnostic code (../shared) is imported via
// the "@shared" alias. It is compiled directly by this build - no separate
// build step - so the desktop app always uses the exact same message/protocol
// logic the mobile client will use.
const sharedDir = fileURLToPath(new URL("../shared", import.meta.url));

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  resolve: {
    alias: {
      "@shared": sharedDir,
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    // Allow serving the sibling ../shared package during development.
    fs: {
      allow: [".."],
    },
    watch: {
      // Do not restart the dev server when the Rust side rebuilds.
      ignored: ["**/src-tauri/**", "**/target/**", "**/config/**"],
    },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "es2022",
    minify: "esbuild",
    sourcemap: false,
  },
});
