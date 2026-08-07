import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import wasm from "vite-plugin-wasm";
import nodePolyfills from "vite-plugin-node-stdlib-browser";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import os from "node:os";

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
// The built-in browser wallet proves against our proof server. It isn't host-reachable in
// docker (and a direct cross-origin call would hit CORS), so proxy /proof → the proof server
// (same-origin). The frontend uses ${origin}/proof when VITE_PROOF_PROXY is set (see walletStore).
const PROOF = process.env.PROOF_URL ?? "http://127.0.0.1:6300";

const proxy = {
  "/api": { target: HARNESS, changeOrigin: true, ws: false },
  "/sync": { target: SYNC, changeOrigin: true, ws: false, rewrite: (p: string) => p.replace(/^\/sync/, "") },
  "/balancer": { target: BALANCER, changeOrigin: true, ws: false, rewrite: (p: string) => p.replace(/^\/balancer/, "") },
  "/proof": { target: PROOF, changeOrigin: true, ws: false, rewrite: (p: string) => p.replace(/^\/proof/, "") },
};

// The compiled presale contract ships its ZK prover/verifier keys + zkir under
// src/managed. FetchZkConfigProvider fetches them from <origin>/keys/* and
// <origin>/zkir/*, so serve those dirs (dev middleware) and emit them into the
// build. Keeps the contract package as the single source of the artifacts.
const MANAGED = resolve(__dirname, "../contracts-midnight/contract-preorder/src/managed");
// The tokenswap (USDMx faucet) contract ships its own ZK keys; its circuit names
// (mintShielded/mintUnshielded/shield/unshield) don't collide with the presale's, so
// both managed dirs are searched for a requested artifact.
const MANAGED_TOKENSWAP = resolve(__dirname, "../contracts-midnight/contract-tokenswap/src/managed");
const MANAGED_DIRS = [MANAGED, MANAGED_TOKENSWAP];
const ZK_DIRS = ["keys", "zkir"] as const;

// Base (non-contract) Midnight circuit params — `midnight/zswap/*` + `midnight/dust/*`.
// The local proof server has these built-in, so the LOCAL flow never asks us for them. But a
// browser-EXTENSION wallet's ProvingProvider routes EVERY key fetch through our KeyMaterialProvider
// (FetchZkConfigProvider → this origin), including the base zswap output/spend/sign circuits — so
// we must serve them too. They live in the Midnight zk-params cache, versioned (…/zswap/<V>/…);
// ledger-v8 uses generation 9 (override via MIDNIGHT_ZK_PARAMS_VERSION without a rebuild).
// Default to the standard local Midnight zk-params cache (the same one the proof server uses,
// per the README) so the EXTENSION-wallet proving path works out of the box in `bun run dev`.
// Docker/CI still override via MIDNIGHT_ZK_PARAMS_DIR (e.g. a bind-mounted /zk-params).
const DEFAULT_ZK_PARAMS_DIR = resolve(os.homedir(), ".cache/midnight/zk-params");
const ZK_PARAMS_DIR =
  process.env.MIDNIGHT_ZK_PARAMS_DIR ?? (existsSync(DEFAULT_ZK_PARAMS_DIR) ? DEFAULT_ZK_PARAMS_DIR : undefined);
const ZK_PARAMS_VERSION = process.env.MIDNIGHT_ZK_PARAMS_VERSION ?? "9";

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
  // Contract circuits (exchange / mintShielded / …) ship in the managed dirs.
  for (const dir of MANAGED_DIRS) {
    const file = resolve(dir, `.${url}`);
    if (existsSync(file)) return file;
  }
  // Base Midnight circuits the extension prover requests, e.g.
  //   /keys/midnight/zswap/output.prover → {DIR}/zswap/{V}/output.prover
  //   /zkir/midnight/zswap/output.bzkir  → {DIR}/zswap/{V}/output.bzkir
  if (ZK_PARAMS_DIR) {
    const m = url.match(/^\/(?:keys|zkir)\/midnight\/(zswap|dust)\/(.+)$/);
    if (m) {
      const file = resolve(ZK_PARAMS_DIR, m[1], ZK_PARAMS_VERSION, m[2]);
      if (existsSync(file)) return file;
    }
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
