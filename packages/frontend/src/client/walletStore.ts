// The buyer's persistent, browser-owned Midnight wallet.
//
// A single seed is generated once and kept in localStorage, so the same shielded
// identity (and its TOKENX holdings) persists across purchases and reloads. The heavy
// wallet facade is connected lazily and cached for the session. On undeployed the
// operator funds this wallet's seed (POST /api/fund-seed); on real networks the buyer
// funds it themselves via the public faucet (the Faucet tab).

import type { ConnectedWallet, MidnightConfig, CachedWalletState } from "@midnight-preorder/engine/browser";

// The built-in wallet's secret seed is stored per-network under `midnight-js-<network>`, so
// each network gets its own persistent shielded identity (and the key never leaks off-device).
const seedKey = (network: string) => `midnight-js-${network}`;
// The SYNCED state (shielded chain-scan + dust) is cached per wallet+network so a refresh resumes
// instead of re-scanning from genesis (the slow part of Midnight sync). Keyed by seed prefix so it
// follows the specific wallet, like the batcher's dust-state file.
const stateKey = (network: string, seed: string) => `midnight-wallet-state-${network}-${seed.slice(0, 16)}`;

let connected: ConnectedWallet | null = null;
let connecting: Promise<ConnectedWallet> | null = null;
// The network of the active/last connection — so getSeed() (used by the dev faucet) and
// disconnect({forget}) target the right per-network key without threading cfg through.
let activeNetwork: string | null = null;

function getSeedFor(network: string): string | null {
  try {
    return localStorage.getItem(seedKey(network));
  } catch {
    return null;
  }
}

function saveSeedFor(network: string, seed: string): void {
  try {
    localStorage.setItem(seedKey(network), seed);
  } catch {
    /* storage disabled — wallet still works for the session, just not persisted */
  }
}

/** The active network's stored seed (or null). Used by the dev faucet. */
export function getSeed(): string | null {
  return activeNetwork ? getSeedFor(activeNetwork) : null;
}

function loadCachedState(network: string, seed: string): CachedWalletState | undefined {
  try {
    const raw = localStorage.getItem(stateKey(network, seed));
    return raw ? (JSON.parse(raw) as CachedWalletState) : undefined;
  } catch {
    return undefined;
  }
}

function saveCachedState(network: string, seed: string, state: CachedWalletState): void {
  try {
    localStorage.setItem(stateKey(network, seed), JSON.stringify(state));
  } catch {
    /* quota exceeded / storage disabled — falls back to a fresh sync next load */
  }
}

// Tears down the active state-saver subscription (set per connection).
let stopSaver: (() => void) | null = null;

/**
 * Persist the wallet's synced state to localStorage as the shielded scan advances (throttled to
 * once / 30s), so the next load RESTORES + resumes instead of re-scanning. Serializes shielded +
 * dust together (~100KB) keyed by this wallet+network.
 */
function startStateSaver(w: ConnectedWallet): void {
  stopSaver?.();
  stopSaver = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const facade = w.walletFacade as any;
  const shielded = facade?.shielded;
  if (!shielded?.state?.subscribe) return;
  let lastSavedAt = 0;
  let lastIndex = -1n;
  let pending: ReturnType<typeof setTimeout> | null = null;
  const save = async () => {
    lastSavedAt = Date.now();
    try {
      const { serializeWalletState } = await import("@midnight-preorder/engine/browser");
      saveCachedState(w.networkId, w.seed, await serializeWalletState(facade));
    } catch {
      /* best-effort */
    }
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sub = shielded.state.subscribe((s: any) => {
    let idx = 0n;
    try {
      idx = BigInt(s?.progress?.appliedIndex ?? 0);
    } catch {
      /* ignore */
    }
    if (idx <= lastIndex) return; // only persist as the scan moves forward
    lastIndex = idx;
    if (Date.now() - lastSavedAt >= 30_000) void save();
    else if (!pending) pending = setTimeout(() => { pending = null; void save(); }, 30_000);
  });
  stopSaver = () => {
    try {
      sub?.unsubscribe?.();
    } catch {
      /* ignore */
    }
    if (pending) clearTimeout(pending);
  };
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
  stopSaver?.();
  stopSaver = null;
  // Capture the seed before clearing — the state-cache key derives from it.
  const seed = connected?.seed ?? (activeNetwork ? getSeedFor(activeNetwork) : null);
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
  if (opts.forget && activeNetwork) {
    try {
      localStorage.removeItem(seedKey(activeNetwork));
      if (seed) localStorage.removeItem(stateKey(activeNetwork, seed));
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
  activeNetwork = cfg.networkId;
  const { connectLocalWallet } = await import("@midnight-preorder/engine/browser");
  // The app's built-in wallet on EVERY network: a seed-based Midnight wallet (the seed is
  // generated once and persisted per-network). It holds its own keys, so it can build + prove
  // the buyer's offer client-side — the one capability browser-extension wallets don't expose.
  // (cfg.proofServer is already routed through the same-origin /proof proxy by fetchMidnightConfig.)
  const seed = getSeedFor(cfg.networkId) ?? undefined;
  // Restore the cached synced state (if any) so the shielded scan resumes instead of re-syncing.
  const cachedState = seed ? loadCachedState(cfg.networkId, seed) : undefined;
  connecting = connectLocalWallet(cfg, { seed, cachedState })
    .then((w) => {
      connected = w;
      saveSeedFor(cfg.networkId, w.seed);
      connecting = null;
      startStateSaver(w); // keep the cache fresh as the wallet syncs
      return w;
    })
    .catch((e) => {
      connecting = null;
      throw e;
    });
  return connecting;
}

/** Browser-extension Midnight wallets currently injected (for the connect menu). */
export async function extensionWalletOptions(): Promise<{ name: string; icon: string }[]> {
  const { listExtensionWallets } = await import("@midnight-preorder/engine/browser");
  return listExtensionWallets();
}

/**
 * Connect a browser-extension (DApp connector) wallet on non-undeployed networks, and cache it
 * as the active wallet (same `connected` slot the local wallet uses, so holdings/buy reuse it).
 */
export async function connectExtension(networkId: string, walletName?: string): Promise<ConnectedWallet> {
  if (connected && connected.kind === "extension") return connected;
  const { connectExtensionWallet } = await import("@midnight-preorder/engine/browser");
  connected = await connectExtensionWallet(networkId, walletName);
  return connected;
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
