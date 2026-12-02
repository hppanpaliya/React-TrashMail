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
      { find: /^(?:\.\.?\/)+(?:api|sse)$/, replacement: demoFile("api.js") },
      { find: /^(?:\.\.?\/)+(?:context\/)?AuthContext$/, replacement: demoFile("session.js") },
    ],
  },
  build: {
    outDir: "../build/demo",
    emptyOutDir: true,
  },
});
