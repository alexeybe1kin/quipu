import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
// QUIPU_PUBLIC=1: the build for other people. It reads no .env file and carries no server address or key,
// so the app opens on "Connect to your server".
const forPublic = process.env.QUIPU_PUBLIC === "1";

export default defineConfig(() => ({
  plugins: [react()],
  envDir: forPublic ? "env-public" : undefined, // a folder that does not exist: no .env file is read
  define: forPublic ? { "import.meta.env.VITE_QUIPU_SERVER": '""', "import.meta.env.VITE_QUIPU_TOKEN": '""' } : undefined,

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
