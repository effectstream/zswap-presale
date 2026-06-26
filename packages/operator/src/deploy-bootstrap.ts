/**
 * deploy-bootstrap.ts — one-shot, IDEMPOTENT deploy of the tokenswap + presale contracts, run
 * BEFORE the rest of the stack starts (the compose `deployer` service; node/operator/frontend
 * depend_on it completing). It deploys a contract only if it isn't already on-chain, OR its
 * compiled code changed (a codeHash of the managed artifacts), OR (presale) its deploy params
 * changed; otherwise it REUSES the persisted/ENV address. It writes the network-scoped address
 * files (+ a .meta.json sidecar holding the hashes) and prints the addresses for ENV pinning.
 *
 * Run: bun run packages/operator/src/deploy-bootstrap.ts
 */
import "@midnight-ntwrk/onchain-runtime-v3"; // WASM init (the src imports below also do this)
import { readFileSync, writeFileSync, readdirSync, statSync, rmSync } from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";

import { CONTRACTS_MIDNIGHT } from "./midnight.ts";
import { redeploy, type DeployParams } from "./deploy.ts";
import { getTokenswapAddress, contractExists } from "./tokenswap.ts";

const NET = process.env.MIDNIGHT_NETWORK_ID || "undeployed";
const log = (m: string) => console.log(`[deploy-bootstrap] ${m}`);

/** Deterministic hash of a contract's compiled managed artifacts (its on-chain code identity). */
function hashManaged(managedDir: string): string {
  const h = createHash("sha256");
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = path.join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else {
        h.update(name);
        h.update(readFileSync(p));
      }
    }
  };
  try {
    walk(managedDir);
  } catch {
    return "";
  }
  return h.digest("hex");
}

function readAddrFile(file: string): string | null {
  try {
    const j = JSON.parse(readFileSync(file, "utf8"));
    return (j.address ?? j.contractAddress ?? null) || null;
  } catch {
    return null;
  }
}
function readMeta(file: string): { codeHash?: string; argsHash?: string } | null {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
function writeMeta(file: string, meta: Record<string, string>): void {
  writeFileSync(file, JSON.stringify(meta, null, 2));
}

async function main(): Promise<void> {
  const p = (rel: string) => path.join(CONTRACTS_MIDNIGHT, rel);
  const presaleManaged = p("contract-preorder/src/managed");
  const tokenswapManaged = p("contract-tokenswap/src/managed");
  const presaleAddrFile = p(`contract-preorder.${NET}.json`);
  const tokenswapAddrFile = p(`contract-tokenswap.${NET}.json`);
  const presaleMetaFile = p(`contract-preorder.${NET}.meta.json`);
  const tokenswapMetaFile = p(`contract-tokenswap.${NET}.meta.json`);

  // Presale deploy params from ENV (defaults live in redeploy()).
  const params: DeployParams = {
    price: process.env.PRESALE_PRICE ? BigInt(process.env.PRESALE_PRICE) : undefined,
    target: process.env.PRESALE_TARGET ? BigInt(process.env.PRESALE_TARGET) : undefined,
    decimals: process.env.PRESALE_DECIMALS ? Number(process.env.PRESALE_DECIMALS) : undefined,
    nightReleased: process.env.PRESALE_NIGHT_RELEASED ? process.env.PRESALE_NIGHT_RELEASED !== "false" : undefined,
    tokenName: process.env.PRESALE_TOKEN_NAME || undefined,
    tokenSymbol: process.env.PRESALE_TOKEN_SYMBOL || undefined,
  };
  const argsHash = createHash("sha256")
    .update(JSON.stringify(params, (_k, v) => (typeof v === "bigint" ? v.toString() : v)))
    .digest("hex");

  log(`network=${NET}`);

  // ── Tokenswap (idempotent) ──────────────────────────────────────────────────
  const tsEnv = process.env.TOKENSWAP_CONTRACT_ADDRESS?.trim();
  const tsHash = hashManaged(tokenswapManaged);
  let tokenswapAddress: string;
  if (tsEnv) {
    log(`tokenswap: ENV-pinned ${tsEnv} (on-chain=${await contractExists(tsEnv)})`);
    tokenswapAddress = tsEnv;
  } else {
    const addr = readAddrFile(tokenswapAddrFile);
    const meta = readMeta(tokenswapMetaFile);
    if (addr && (await contractExists(addr)) && meta?.codeHash === tsHash) {
      log(`tokenswap: reusing ${addr} (on-chain, unchanged)`);
      tokenswapAddress = addr;
    } else {
      log(`tokenswap: ${addr ? (meta?.codeHash === tsHash ? "not on-chain" : "code changed") : "not deployed"} — deploying`);
      if (addr) rmSync(tokenswapAddrFile, { force: true }); // force getTokenswapAddress to redeploy
      tokenswapAddress = await getTokenswapAddress(); // deploys + writes the addr file
      writeMeta(tokenswapMetaFile, { codeHash: tsHash });
      log(`tokenswap: deployed ${tokenswapAddress}`);
    }
  }

  // ── Presale (idempotent) ────────────────────────────────────────────────────
  const pEnv = process.env.PRESALE_CONTRACT_ADDRESS?.trim();
  const pHash = hashManaged(presaleManaged);
  let presaleAddress: string;
  if (pEnv) {
    log(`presale: ENV-pinned ${pEnv} (on-chain=${await contractExists(pEnv)})`);
    presaleAddress = pEnv;
  } else {
    const addr = readAddrFile(presaleAddrFile);
    const meta = readMeta(presaleMetaFile);
    if (addr && (await contractExists(addr)) && meta?.codeHash === pHash && meta?.argsHash === argsHash) {
      log(`presale: reusing ${addr} (on-chain, unchanged)`);
      presaleAddress = addr;
    } else {
      log(`presale: ${addr ? (await contractExists(addr) ? "code/params changed" : "not on-chain") : "not deployed"} — deploying`);
      const r = await redeploy(params); // deploys + writes the addr file
      writeMeta(presaleMetaFile, { codeHash: pHash, argsHash });
      presaleAddress = r.contractAddress;
      log(`presale: deployed ${presaleAddress}`);
    }
  }

  log("─── addresses (export these as ENV to pin) ───");
  console.log(`TOKENSWAP_CONTRACT_ADDRESS=${tokenswapAddress}`);
  console.log(`PRESALE_CONTRACT_ADDRESS=${presaleAddress}`);
  process.exit(0);
}

main().catch((e) => {
  console.error("[deploy-bootstrap] FAILED:", e instanceof Error ? (e.stack ?? e.message) : e);
  process.exit(1);
});
