// Browser-side USDMx faucet/swap client. The operator deploys the singleton swap
// contract and serves its address at /api/tokenswap/config; here we connect the
// persistent wallet to it and run the four ops, each of which builds + proves in the
// wallet and submits via the balancer (which pays DUST).

import type { MidnightConfig } from "@midnight-preorder/engine/browser";
import { getWallet } from "./walletStore";

interface SwapConfigResponse {
  contractAddress: string;
  networkId: string;
  indexerUri: string;
  indexerWsUri: string;
  proofServerUri: string;
}

let cachedCfg: MidnightConfig | null = null;

/** Fetch (and cache) the tokenswap contract config — deploys the singleton on first hit.
    Only the contract ADDRESS comes from /api/tokenswap/config (the operator); the network
    endpoints (indexer + nodeUri + the same-origin /proof-proxied proof server) come from
    fetchMidnightConfig, so the built-in wallet proves/syncs against browser-reachable URLs
    (the operator's config carries its own internal proof-server:6300, unreachable here). */
export async function tokenswapConfig(): Promise<MidnightConfig> {
  if (cachedCfg) return cachedCfg;
  const { fetchMidnightConfig } = await import("@midnight-preorder/engine/browser");
  const res = await fetch("/api/tokenswap/config", { headers: { Accept: "application/json" } });
  const text = await res.text();
  if (!res.ok) throw new Error(`tokenswap config ${res.status}: ${text.slice(0, 200)}`);
  const c = JSON.parse(text) as SwapConfigResponse;
  const base = await fetchMidnightConfig();
  cachedCfg = { ...base, contractAddress: c.contractAddress };
  return cachedCfg;
}

/** The USDMx swap contract address (for holdings/explorer links). */
export async function tokenswapAddress(): Promise<string> {
  return (await tokenswapConfig()).contractAddress;
}

async function run<T>(fn: (m: typeof import("@midnight-preorder/engine/browser")) => Promise<T>): Promise<T> {
  const mod = await import("@midnight-preorder/engine/browser");
  return fn(mod);
}

/** Mint shielded (private) USDMx to the connected wallet. */
export async function mintShielded(amount: bigint): Promise<{ txHash: string }> {
  const cfg = await tokenswapConfig();
  const wallet = await getWallet(cfg);
  console.log("🔎[wallet-route] mintShielded → wallet.kind=", wallet.kind,
    "addr=", wallet.shieldedAddressBech32?.slice(0, 28), "→", wallet.kind === "extension" ? "CONNECTOR path (Lace)" : "LOCAL/JS path");
  return run((m) => m.swapMintShielded(wallet, cfg as any, amount));
}

/** Mint unshielded (public) USDMx to the connected wallet. */
export async function mintUnshielded(amount: bigint): Promise<{ txHash: string }> {
  const cfg = await tokenswapConfig();
  const wallet = await getWallet(cfg);
  return run((m) => m.swapMintUnshielded(wallet, cfg as any, amount));
}

/** Shield step 1: deposit unshielded USDMx under a fresh secret. Returns the secret to
    pass to claimShield. */
export async function depositForShield(amount: bigint): Promise<{ txHash: string; secret: string }> {
  const cfg = await tokenswapConfig();
  const wallet = await getWallet(cfg);
  return run((m) => m.swapDepositForShield(wallet, cfg as any, amount));
}

/** Shield step 2: reveal the secret → mint the escrowed shielded USDMx. */
export async function claimShield(secret: string): Promise<{ txHash: string }> {
  const cfg = await tokenswapConfig();
  const wallet = await getWallet(cfg);
  return run((m) => m.swapClaimShield(wallet, cfg as any, secret));
}

/** Convert shielded USDMx → unshielded (deposit shielded, receive unshielded). */
export async function unshield(amount: bigint): Promise<{ txHash: string; imbalances: { token: string } }> {
  const cfg = await tokenswapConfig();
  const wallet = await getWallet(cfg);
  return run((m) => m.swapUnshield(wallet, cfg as any, amount));
}
