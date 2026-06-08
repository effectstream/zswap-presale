import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The dashboard is a THIN client for the preorder test-harness HTTP API. All
// Midnight/ZSwap/wallet work happens server-side in the harness — the browser only
// calls /api/* and renders the result. In dev and preview we proxy /api → the harness
// (default http://127.0.0.1:3340) so the page talks to it same-origin (no CORS).
const HARNESS = process.env.HARNESS_URL ?? "http://127.0.0.1:3340";

const proxy = {
  "/api": {
    target: HARNESS,
    changeOrigin: true,
    // SSE: /api/events is a long-lived stream; don't buffer it.
    ws: false,
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 10599,
    host: true,
    proxy,
  },
  preview: {
    port: 10599,
    host: true,
    proxy,
  },
  build: {
    target: "esnext",
    outDir: "dist",
  },
});
