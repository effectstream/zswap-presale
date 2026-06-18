// Real Midnight wallet for the browser, via @effectstream/wallets.
//
// We use the LOCAL (seed-based) connector in *facade mode*: MidnightLocalConnector.
// connectFromSeed({networkUrls}) gives the full WalletFacade (shielded + dust +
// unshielded), which can build/balance/prove/submit. Proving runs on the proof server
// (the facade ships the unproven tx there) — the browser only coordinates.
//
// Heavy Midnight SDK (ledger-v8 / onchain-runtime WASM) — only ever loaded lazily.

import { Buffer } from "buffer";
import { MidnightLocalConnector, type MidnightLocalApi } from "@effectstream/wallets/midnight-local";
import {
  ShieldedAddress,
  ShieldedCoinPublicKey,
  ShieldedEncryptionPublicKey,
} from "@midnight-ntwrk/wallet-sdk-address-format";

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
  /** Raw coinPublicKey hex (what MidnightLocal exposes). */
  shieldedAddress?: string;
  /** Human-readable Midnight shielded address (Bech32m, "mn_shield-addr_…"). */
  shieldedAddressBech32?: string;
  dustAddress?: string;
  /** @midnight-ntwrk/wallet-sdk-facade WalletFacade (submit/balance/prove/state). */
  walletFacade: unknown;
  /** Raw WalletResult from @effectstream/midnight-contracts (secret keys, etc.). */
  walletResult: unknown;
}

/** Derive the human-readable Bech32m shielded address ("mn_shield-addr_…") from the
    wallet's coin + encryption public keys. Returns undefined if it can't be built. */
function toBech32mShieldedAddress(walletResult: unknown, networkId: string): string | undefined {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const zk = (walletResult as any)?.zswapSecretKeys;
    const cpkHex = String(zk?.coinPublicKey ?? "").replace(/^0x/, "");
    const epkHex = String(zk?.encryptionPublicKey ?? "").replace(/^0x/, "");
    if (cpkHex.length !== 64 || epkHex.length !== 64) return undefined;
    const addr = new ShieldedAddress(
      new ShieldedCoinPublicKey(Buffer.from(cpkHex, "hex")),
      new ShieldedEncryptionPublicKey(Buffer.from(epkHex, "hex")),
    );
    return ShieldedAddress.codec.encode(networkId as never, addr).asString();
  } catch {
    return undefined;
  }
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
    shieldedAddressBech32: toBech32mShieldedAddress(api.walletResult, cfg.networkId),
    dustAddress: api.dustAddress,
    walletFacade: api.walletFacade,
    walletResult: api.walletResult,
  };
}
