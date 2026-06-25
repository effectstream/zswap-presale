import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import wasm from "vite-plugin-wasm";
import nodePolyfills from "vite-plugin-node-stdlib-browser";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// The dashboard runs in two modes (VITE_PRESALE_MODE):
//  - "harness": thin client over the test harness on /api (default; powers the e2e demo).
//  - "chain":   real wallet-backed dApp — reads from the sync-node (/sync → :9999) and, with a
//               connected @effectstream/wallets Midnight wallet, builds + proves (via the proof
//               server) + submits client-side.
const HARNESS = process.env.HARNESS_URL ?? "http://127.0.0.1:3340";
const SYNC = process.env.SYNC_URL ?? "http://127.0.0.1:9999";
// Balancing batcher (operator infra): a client-side exchange ships its proven,
// unbalanced tx here to have DUST added + submitted, so buyers need no DUST.
const BALANCER = process.env.BALANCER_URL ?? "http://127.0.0.1:3334";

const proxy = {
  "/api": { target: HARNESS, changeOrigin: true, ws: false },
  "/sync": { target: SYNC, changeOrigin: true, ws: false, rewrite: (p: string) => p.replace(/^\/sync/, "") },
  "/balancer": { target: BALANCER, changeOrigin: true, ws: false, rewrite: (p: string) => p.replace(/^\/balancer/, "") },
};

// The compiled presale contract ships its ZK prover/verifier keys + zkir under
// src/managed. FetchZkConfigProvider fetches them from <origin>/keys/* and
// <origin>/zkir/*, so serve those dirs (dev middleware) and emit them into the
// build. Keeps the contract package as the single source of the artifacts.
const MANAGED = resolve(__dirname, "../contracts-midnight/contract-preorder/src/managed");
// The tokenswap (TOKENX faucet) contract ships its own ZK keys; its circuit names
// (mintShielded/mintUnshielded/shield/unshield) don't collide with the presale's, so
// both managed dirs are searched for a requested artifact.
const MANAGED_TOKENSWAP = resolve(__dirname, "../contracts-midnight/contract-tokenswap/src/managed");
const MANAGED_DIRS = [MANAGED, MANAGED_TOKENSWAP];
const ZK_DIRS = ["keys", "zkir"] as const;
const ZK_FILES = [
  "keys/cancel.prover", "keys/cancel.verifier",
  "keys/exchange.prover", "keys/exchange.verifier",
  "keys/withdraw.prover", "keys/withdraw.verifier",
  "zkir/cancel.bzkir", "zkir/cancel.zkir",
  "zkir/exchange.bzkir", "zkir/exchange.zkir",
  "zkir/withdraw.bzkir", "zkir/withdraw.zkir",
  "keys/mintShielded.prover", "keys/mintShielded.verifier",
  "keys/mintUnshielded.prover", "keys/mintUnshielded.verifier",
  "keys/depositForShield.prover", "keys/depositForShield.verifier",
  "keys/claimShield.prover", "keys/claimShield.verifier",
  "keys/unshield.prover", "keys/unshield.verifier",
  "zkir/mintShielded.bzkir", "zkir/mintShielded.zkir",
  "zkir/mintUnshielded.bzkir", "zkir/mintUnshielded.zkir",
  "zkir/depositForShield.bzkir", "zkir/depositForShield.zkir",
  "zkir/claimShield.bzkir", "zkir/claimShield.zkir",
  "zkir/unshield.bzkir", "zkir/unshield.zkir",
];

function findArtifact(url: string): string | null {
  for (const dir of MANAGED_DIRS) {
    const file = resolve(dir, `.${url}`);
    if (existsSync(file)) return file;
  }
  return null;
}

function zkArtifacts(): Plugin {
  return {
    name: "presale-zk-artifacts",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? "").split("?")[0];
        if (ZK_DIRS.some((d) => url.startsWith(`/${d}/`))) {
          const file = findArtifact(url);
          if (file) {
            res.setHeader("Content-Type", "application/octet-stream");
            res.end(readFileSync(file));
            return;
          }
          // CRITICAL: a missing key (e.g. the built-in midnight/zswap/* circuits the
          // proof server already has) must 404 — NOT fall through to the SPA index.html
          // fallback, which would feed HTML to the proof server and 400 every /prove.
          res.statusCode = 404;
          res.end("zk artifact not found");
          return;
        }
        next();
      });
    },
    generateBundle() {
      for (const rel of ZK_FILES) {
        for (const dir of MANAGED_DIRS) {
          const file = resolve(dir, rel);
          if (existsSync(file)) {
            this.emitFile({ type: "asset", fileName: rel, source: readFileSync(file) });
            break;
          }
        }
      }
    },
  };
}

export default defineConfig({
  // No vite-plugin-top-level-await: target is esnext (below), which supports top-level
  // await natively — vite-plugin-wasm only needs the TLA plugin for non-esnext targets.
  // Dropping it keeps the toolchain pure-bun (that plugin's esbuild loader uses Node's
  // Module.prototype.require, which bun doesn't implement → "virtualModule.require is not
  // a function" when vite runs under bun).
  plugins: [wasm(), react(), nodePolyfills(), zkArtifacts()],
  resolve: {
    // Avoid duplicate typebox format registries (Midnight SDK validators).
    dedupe: ["@sinclair/typebox"],
  },
  optimizeDeps: {
    // The onchain-runtime WASM must load at runtime, not be pre-bundled.
    exclude: ["@midnight-ntwrk/onchain-runtime-v3"],
    esbuildOptions: { target: "esnext" },
  },
  server: { port: 10599, host: true, proxy },
  preview: { port: 10599, host: true, proxy },
  build: { target: "esnext", outDir: "dist" },
});
