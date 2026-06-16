// Real Midnight wallet for the browser, via @effectstream/wallets.
//
// We use the LOCAL (seed-based) connector in *facade mode* — `walletLogin({mode:
// MidnightLocal})` only does signing-only, so we call MidnightLocalConnector.
// connectFromSeed({networkUrls}) directly to get the full WalletFacade (shielded +
// dust + unshielded), which can build/balance/prove/submit against the local
// `undeployed` stack. Proving itself runs on the proof server (the facade ships the
// unproven tx there) — the browser only coordinates.
//
// This module pulls in the heavy Midnight SDK (ledger-v8 / onchain-runtime WASM), so
// it is only ever loaded lazily, in chain mode (never in the harness/demo bundle).

import { MidnightLocalConnector, type MidnightLocalApi } from "@effectstream/wallets/midnight-local";

export interface NetworkUrls {
  indexer: string;
  indexerWS: string;
  node: string;
  proofServer: string;
  id?: string;
}

export interface MidnightConfig {
  contractAddress: string;
  indexer: string;
  indexerWS: string;
  proofServer: string;
  networkId: string;
}

export interface ConnectedWallet {
  seed: string;
  networkId: string;
  unshieldedAddress: string;
  shieldedAddress?: string;
  dustAddress?: string;
  /** @midnight-ntwrk/wallet-sdk-facade WalletFacade (submit/balance/prove/state). */
  walletFacade: unknown;
  /** Raw WalletResult from @effectstream/midnight-contracts (secret keys, etc.). */
  walletResult: unknown;
}

/** Public Midnight endpoints, read from the sync-node (proxied at /sync). Pass a
    contract address to target a specific tracked presale (defaults to the boot one). */
export async function fetchMidnightConfig(contractAddress?: string): Promise<MidnightConfig> {
  const q = contractAddress ? `?contract=${encodeURIComponent(contractAddress)}` : "";
  const res = await fetch(`/sync/api/midnight/config${q}`, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`midnight config: ${res.status} ${res.statusText}`);
  const c = (await res.json()) as Record<string, string>;
  return {
    contractAddress: c.contractAddress,
    indexer: c.indexerUri,
    indexerWS: c.indexerWsUri,
    proofServer: c.proofServerUri,
    networkId: c.networkId,
  };
}

/**
 * Bring up a full local Midnight wallet from a (generated or provided) seed,
 * connected to the live indexer/node/proof-server. Returns the facade + addresses.
 * The node RPC isn't in /api/midnight/config, so it's supplied separately (defaults
 * to the local dev node on :9944).
 */
export async function connectLocalWallet(
  cfg: MidnightConfig,
  opts: { seed?: string; nodeUrl?: string; syncMode?: "all" | "dust-only" } = {},
): Promise<ConnectedWallet> {
  const urls: NetworkUrls = {
    indexer: cfg.indexer,
    indexerWS: cfg.indexerWS,
    node: opts.nodeUrl ?? "http://127.0.0.1:9944",
    proofServer: cfg.proofServer,
    id: cfg.networkId,
  };
  const provider = await MidnightLocalConnector.instance().connectFromSeed({
    seed: opts.seed,
    networkId: cfg.networkId,
    networkUrls: urls,
    syncMode: opts.syncMode ?? "all",
  });
  const api = provider.getConnection().api as unknown as MidnightLocalApi;
  return {
    seed: api.seed,
    networkId: cfg.networkId,
    unshieldedAddress: api.unshieldedAddress,
    shieldedAddress: api.shieldedAddress,
    dustAddress: api.dustAddress,
    walletFacade: api.walletFacade,
    walletResult: api.walletResult,
  };
}
