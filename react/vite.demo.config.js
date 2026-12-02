import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const demoFile = (file) => fileURLToPath(new URL("./demo/" + file, import.meta.url));

export default defineConfig({
  root: demoFile(""),
  base: "/demo/",
  publicDir: false,
  envPrefix: [],
  plugins: [react(), tailwindcss()],
  resolve: {
    // Share mailbox components while keeping production requests and sessions out of this build.
    alias: [
      { find: /^(?:\.\.?\/)+(?:utils\/)?browserStorage$/, replacement: demoFile("storage.js") },
      { find: /^(?:\.\.?\/)+(?:api|sse)$/, replacement: demoFile("api.js") },
      { find: /^(?:\.\.?\/)+(?:context\/)?AuthContext$/, replacement: demoFile("session.jsx") },
    ],
  },
  build: {
    outDir: "../build/demo",
    emptyOutDir: true,
  },
});
