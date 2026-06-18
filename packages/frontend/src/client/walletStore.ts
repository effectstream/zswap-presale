// The buyer's persistent, browser-owned Midnight wallet.
//
// A single seed is generated once and kept in localStorage, so the same shielded
// identity (and its TOKENX holdings) persists across purchases and reloads. The heavy
// wallet facade is connected lazily and cached for the session. On undeployed the
// operator funds this wallet's seed (POST /api/fund-seed); on real networks the buyer
// funds it themselves via the public faucet (the Faucet tab).

import type { ConnectedWallet, MidnightConfig } from "@midnight-preorder/engine/browser";

const SEED_KEY = "zswap_presale_seed";

let connected: ConnectedWallet | null = null;
let connecting: Promise<ConnectedWallet> | null = null;

export function getSeed(): string | null {
  try {
    return localStorage.getItem(SEED_KEY);
  } catch {
    return null;
  }
}

function saveSeed(seed: string): void {
  try {
    localStorage.setItem(SEED_KEY, seed);
  } catch {
    /* storage disabled — wallet still works for the session, just not persisted */
  }
}

/** The connected wallet's human-readable Midnight address (mn_…), or null. */
export function walletAddress(): string | null {
  return connected?.shieldedAddressBech32 ?? connected?.shieldedAddress ?? null;
}

export function isConnected(): boolean {
  return connected !== null;
}

/** Drop the cached session connection. `forget` also clears the persisted seed (a
    fresh identity will be generated on the next connect). */
export function disconnect(opts: { forget?: boolean } = {}): void {
  if (connected) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (connected.walletFacade as any)?.stop?.();
    } catch {
      /* ignore */
    }
  }
  connected = null;
  connecting = null;
  if (opts.forget) {
    try {
      localStorage.removeItem(SEED_KEY);
    } catch {
      /* ignore */
    }
  }
}

/**
 * Get the persistent wallet, connecting (and caching) it on first use. Reuses the
 * stored seed, or generates + persists one the first time.
 */
export async function getWallet(cfg: MidnightConfig): Promise<ConnectedWallet> {
  if (connected) return connected;
  if (connecting) return connecting;
  const { connectLocalWallet } = await import("@midnight-preorder/engine/browser");
  const seed = getSeed() ?? undefined;
  connecting = connectLocalWallet(cfg, { seed })
    .then((w) => {
      connected = w;
      saveSeed(w.seed);
      connecting = null;
      return w;
    })
    .catch((e) => {
      connecting = null;
      throw e;
    });
  return connecting;
}

/** Read the persistent wallet's NIGHT + TOKENX(contract) holdings (connects if needed). */
export async function readWalletHoldings(
  cfg: MidnightConfig,
  contractAddress: string,
): Promise<{ night: bigint; tokens: bigint }> {
  const { readHoldings } = await import("@midnight-preorder/engine/browser");
  const wallet = await getWallet(cfg);
  return readHoldings(wallet, contractAddress);
}

/** Holdings for a contract, fetching the network config itself. */
export async function holdingsFor(contractAddress: string): Promise<{ night: bigint; tokens: bigint }> {
  const { fetchMidnightConfig } = await import("@midnight-preorder/engine/browser");
  const cfg = await fetchMidnightConfig(contractAddress);
  return readWalletHoldings(cfg, contractAddress);
}

/** The connected wallet's holdings across the given contracts (NIGHT + per-contract
    TOKENX). Returns empty when no wallet is connected (never triggers a connect). */
export async function myHoldings(
  contractAddresses: string[],
): Promise<{ night: bigint; tokens: Record<string, bigint> }> {
  if (!connected) return { night: 0n, tokens: {} };
  const { readHoldingsAcross } = await import("@midnight-preorder/engine/browser");
  return readHoldingsAcross(connected, contractAddresses);
}

/** Dev faucet (undeployed): the operator funds the connected wallet's seed with
    `night` NIGHT. Requires a wallet (seed) to exist. */
export async function faucetFund(night: bigint): Promise<void> {
  const seed = getSeed();
  if (!seed) throw new Error("connect a wallet first");
  const res = await fetch("/api/fund-seed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ seed, night: night.toString() }),
  });
  if (!res.ok) throw new Error(`faucet ${res.status}: ${(await res.text()).slice(0, 200)}`);
}
