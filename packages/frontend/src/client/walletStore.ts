// The buyer's browser-owned Midnight wallet — ONE active connection cached for the session,
// of either kind:
//   - injected (Lace): the real browser wallet owns the keys + does coin selection + proving
//     (makeIntent). The wallet-first path; the buyer's secrets never leave the extension.
//   - local (seed): a generated seed kept in localStorage (dev / fallback). On undeployed the
//     operator funds it; the same shielded identity persists across reloads.
// The buy/cancel flow + holdings reads branch on the active wallet's kind.

import type { ConnectedWallet, MidnightConfig, InjectedWallet } from "@midnight-preorder/engine/browser";

const SEED_KEY = "zswap_presale_seed";

export type ActiveWallet =
  | { kind: "local"; wallet: ConnectedWallet }
  | { kind: "injected"; wallet: InjectedWallet };

let active: ActiveWallet | null = null;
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

/** The active connection (or null), for the buy/cancel flow to branch on. */
export function getActiveWallet(): ActiveWallet | null {
  return active;
}

/** Which kind of wallet is connected: "local", "injected", or null. */
export function walletKind(): "local" | "injected" | null {
  return active?.kind ?? null;
}

/** The active wallet's human-readable shielded address (bech32m mn_…), or null. */
export function walletAddress(): string | null {
  if (!active) return null;
  if (active.kind === "injected") return active.wallet.shieldedAddress;
  return active.wallet.shieldedAddressBech32 ?? active.wallet.shieldedAddress ?? null;
}

export function isConnected(): boolean {
  return active !== null;
}

/** Drop the cached session connection. `forget` also clears the persisted local seed. */
export function disconnect(opts: { forget?: boolean } = {}): void {
  if (active?.kind === "local") {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (active.wallet.walletFacade as any)?.stop?.();
    } catch {
      /* ignore */
    }
  }
  active = null;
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
 * Connect the REAL injected browser wallet (Lace) for the config's network and cache it as
 * the active connection. `walletName` selects a specific injected wallet (rdns); omitted →
 * the first available. Throws if no Midnight wallet is installed.
 */
export async function connectInjected(cfg: MidnightConfig, walletName?: string): Promise<InjectedWallet> {
  if (active?.kind === "injected") return active.wallet;
  const { connectInjectedWallet } = await import("@midnight-preorder/engine/browser");
  const w = await connectInjectedWallet(cfg.networkId, walletName);
  active = { kind: "injected", wallet: w };
  return w;
}

/**
 * Connect the LOCAL seed wallet (dev / fallback), connecting (and caching) it on first use.
 * Reuses the stored seed, or generates + persists one the first time.
 */
export async function getWallet(cfg: MidnightConfig): Promise<ConnectedWallet> {
  if (active?.kind === "local") return active.wallet;
  if (connecting) return connecting;
  const { connectLocalWallet } = await import("@midnight-preorder/engine/browser");
  const seed = getSeed() ?? undefined;
  connecting = connectLocalWallet(cfg, { seed })
    .then((w) => {
      active = { kind: "local", wallet: w };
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

/** Holdings (NIGHT + TOKENX of `contractAddress`) from the ACTIVE wallet, fetching its own
    network config. Returns zeros when no wallet is connected (never triggers a connect). */
export async function holdingsFor(contractAddress: string): Promise<{ night: bigint; tokens: bigint }> {
  if (!active) return { night: 0n, tokens: 0n };
  const eng = await import("@midnight-preorder/engine/browser");
  if (active.kind === "injected") return eng.readInjectedHoldings(active.wallet, contractAddress);
  return eng.readHoldings(active.wallet, contractAddress);
}

/** The active wallet's holdings across the given contracts (NIGHT + per-contract TOKENX).
    Returns empty when no wallet is connected (never triggers a connect). */
export async function myHoldings(
  contractAddresses: string[],
): Promise<{ night: bigint; tokens: Record<string, bigint> }> {
  if (!active) return { night: 0n, tokens: {} };
  const eng = await import("@midnight-preorder/engine/browser");
  if (active.kind === "local") return eng.readHoldingsAcross(active.wallet, contractAddresses);
  // injected: NIGHT is contract-independent; read each contract's TOKENX.
  const tokens: Record<string, bigint> = {};
  let night = 0n;
  for (const addr of contractAddresses) {
    const h = await eng.readInjectedHoldings(active.wallet, addr);
    night = h.night;
    tokens[addr] = h.tokens;
  }
  return { night, tokens };
}

/** Dev faucet (undeployed): fund the connected wallet with `night` NIGHT. For an injected
    wallet the operator master sends to its shielded address; for a local wallet it funds the
    seed. Requires a connected wallet. */
export async function faucetFund(night: bigint): Promise<void> {
  if (!active) throw new Error("connect a wallet first");
  if (active.kind === "injected") {
    // Genesis/master sends native SHIELDED NIGHT to the connected wallet's SHIELDED address —
    // directly spendable by the buy offer (no in-wallet shielding step needed).
    const res = await fetch(`/api/fund-undeployed/${encodeURIComponent(active.wallet.shieldedAddress)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ night: night.toString() }),
    });
    if (!res.ok) throw new Error(`faucet ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return;
  }
  const seed = getSeed();
  if (!seed) throw new Error("connect a wallet first");
  const res = await fetch("/api/fund-seed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ seed, night: night.toString() }),
  });
  if (!res.ok) throw new Error(`faucet ${res.status}: ${(await res.text()).slice(0, 200)}`);
}
