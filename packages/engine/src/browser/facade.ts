// Direct WalletFacade build WITH serialize/restore, so the browser wallet can resume from a
// cached state instead of re-syncing the shielded chain scan from genesis (the slow part).
//
// This mirrors @effectstream/midnight-contracts `buildWalletFacade` (which MidnightLocalConnector
// uses) but adds SHIELDED restore — the upstream one only restores dust. The shielded + dust
// wallets each expose serializeState()/restore() (wallet-sdk-shielded / wallet-sdk-dust-wallet);
// the unshielded wallet is UTXO-based and rebuilds instantly from its public key, so it isn't cached.
//
// Heavy Midnight SDK (WASM) — only imported on the browser wallet path (lazy via wallet.ts).

import { Buffer } from "buffer";
import { ShieldedWallet } from "@midnight-ntwrk/wallet-sdk-shielded";
import { DustWallet } from "@midnight-ntwrk/wallet-sdk-dust-wallet";
import {
  UnshieldedWallet,
  createKeystore,
  PublicKey,
  InMemoryTransactionHistoryStorage,
} from "@midnight-ntwrk/wallet-sdk-unshielded-wallet";
import { WalletFacade } from "@midnight-ntwrk/wallet-sdk-facade";
import { HDWallet, Roles } from "@midnight-ntwrk/wallet-sdk-hd";
import { DustSecretKey, LedgerParameters, ZswapSecretKeys } from "@midnight-ntwrk/ledger-v8";
import { MidnightBech32m } from "@midnight-ntwrk/wallet-sdk-address-format";

// From @effectstream/midnight-contracts CONSTANTS (dust fee tuning) — kept in sync by value.
const DUST_FEE_OVERHEAD = 300_000_000_000_000n;
const DUST_FEE_BLOCKS_MARGIN = 5;

/** First emitted value of an Observable-like, without an rxjs dependency. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function firstValue<T = any>(obs: { subscribe: (o: any) => any }): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let done = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let sub: any;
    const stop = () => setTimeout(() => { try { sub?.unsubscribe?.(); } catch { /* ignore */ } }, 0);
    sub = obs.subscribe({
      next: (v: T) => { if (!done) { done = true; resolve(v); stop(); } },
      error: (e: unknown) => { if (!done) { done = true; reject(e); stop(); } },
    });
    if (done) stop();
  });
}

export interface FacadeNetworkUrls {
  indexer: string;
  indexerWS: string;
  node: string;
  proofServer: string;
}

/** Serialized per-component wallet state (what we persist to resume). */
export interface CachedWalletState {
  shielded?: string | null;
  dust?: string | null;
}

export interface BuiltFacade {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  wallet: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  zswapSecretKeys: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dustSecretKey: any;
  dustAddress: string;
  unshieldedAddress: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  unshieldedKeystore: any;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function deriveSeedForRole(seed: string, role: any): Uint8Array {
  const r = HDWallet.fromSeed(Buffer.from(seed, "hex"));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if ((r as any).type !== "seedOk") throw new Error(`HD wallet: ${(r as any).type}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = (r as any).hdWallet.selectAccount(0).selectRole(role).deriveKeyAt(0);
  if (d.type === "keyOutOfBounds") throw new Error(`key derivation out of bounds for role ${role}`);
  return Buffer.from(d.key);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createWalletConfiguration(urls: FacadeNetworkUrls, networkId: string): any {
  return {
    indexerClientConnection: { indexerHttpUrl: urls.indexer, indexerWsUrl: urls.indexerWS },
    provingServerUrl: new URL(urls.proofServer),
    relayURL: new URL(urls.node.replace("http", "ws")),
    networkId,
    txHistoryStorage: new InMemoryTransactionHistoryStorage(),
    costParameters: { additionalFeeOverhead: DUST_FEE_OVERHEAD, feeBlocksMargin: DUST_FEE_BLOCKS_MARGIN },
  };
}

/**
 * Build the full WalletFacade (shielded + dust + unshielded) from a seed. When `cached.shielded`
 * / `cached.dust` are provided, the matching wallet is `restore()`d from that serialized state
 * (resuming its sync) instead of started from seed — skipping the slow re-scan.
 */
export async function buildWalletFacadeCached(
  urls: FacadeNetworkUrls,
  seed: string,
  networkId: string,
  cached?: CachedWalletState,
): Promise<BuiltFacade> {
  const shieldedSeed = deriveSeedForRole(seed, Roles.Zswap);
  const dustSeed = deriveSeedForRole(seed, Roles.Dust);
  const unshieldedSeed = deriveSeedForRole(seed, Roles.NightExternal);

  const config = createWalletConfiguration(urls, networkId);
  const keystore = createKeystore(unshieldedSeed, networkId as never);

  // Shielded — the slow one: restore from cache (resume the scan) or start fresh. A corrupt or
  // version-incompatible cache must never brick the wallet, so fall back to a full sync on error.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let shieldedWallet: any;
  if (cached?.shielded) {
    try {
      shieldedWallet = ShieldedWallet(config).restore(cached.shielded);
    } catch (e) {
      console.warn("[wallet] shielded state restore failed — falling back to a full sync:", e);
    }
  }
  if (!shieldedWallet) shieldedWallet = ShieldedWallet(config).startWithSeed(shieldedSeed);

  // Dust — same pattern (its own config carries the ledger params).
  const dustConfig = {
    ...config,
    costParameters: {
      ledgerParams: LedgerParameters.initialParameters(),
      additionalFeeOverhead: DUST_FEE_OVERHEAD,
      feeBlocksMargin: DUST_FEE_BLOCKS_MARGIN,
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let dustWallet: any;
  if (cached?.dust) {
    try {
      dustWallet = DustWallet(dustConfig).restore(cached.dust);
    } catch (e) {
      console.warn("[wallet] dust state restore failed — falling back to a full sync:", e);
    }
  }
  if (!dustWallet) dustWallet = DustWallet(dustConfig).startWithSeed(dustSeed, LedgerParameters.initialParameters().dust);

  // Unshielded — UTXO-based, rebuilds instantly from the public key; never cached.
  const unshieldedWallet = UnshieldedWallet({
    ...config,
    txHistoryStorage: new InMemoryTransactionHistoryStorage(),
  }).startWithPublicKey(PublicKey.fromKeyStore(keystore));

  const zswapSecretKeys = ZswapSecretKeys.fromSeed(shieldedSeed);
  const dustSecretKey = DustSecretKey.fromSeed(dustSeed);

  const wallet = await WalletFacade.init({
    configuration: config,
    shielded: () => shieldedWallet,
    unshielded: () => unshieldedWallet,
    dust: () => dustWallet,
  });
  await wallet.start(zswapSecretKeys, dustSecretKey);

  const unshieldedAddress = keystore.getBech32Address().asString();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dustState = await firstValue<any>((wallet.dust as any).state);
  const dustAddress = MidnightBech32m.encode(networkId as never, dustState.address).asString();

  return { wallet, zswapSecretKeys, dustSecretKey, dustAddress, unshieldedAddress, unshieldedKeystore: keystore };
}

/** Serialize the shielded + dust state for caching (best-effort; either may be null). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function serializeWalletState(wallet: any): Promise<CachedWalletState> {
  const safe = async (fn: () => Promise<string>): Promise<string | null> => {
    try {
      return await fn();
    } catch {
      return null;
    }
  };
  const [shielded, dust] = await Promise.all([
    safe(() => wallet.shielded.serializeState()),
    safe(() => wallet.dust.serializeState()),
  ]);
  return { shielded, dust };
}
