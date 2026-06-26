// Real Midnight wallet for the browser, via @effectstream/wallets.
//
// We use the LOCAL (seed-based) connector in *facade mode*: MidnightLocalConnector.
// connectFromSeed({networkUrls}) gives the full WalletFacade (shielded + dust +
// unshielded), which can build/balance/prove/submit. Proving runs on the proof server
// (the facade ships the unproven tx there) — the browser only coordinates.
//
// Heavy Midnight SDK (ledger-v8 / onchain-runtime WASM) — only ever loaded lazily.

import { Buffer } from "buffer";
import type { CachedWalletState } from "./facade.ts";
import {
  ShieldedAddress,
  ShieldedCoinPublicKey,
  ShieldedEncryptionPublicKey,
  MidnightBech32m,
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
  /** Substrate node RPC — the built-in browser wallet's facade syncs/operates against it. */
  nodeUri?: string;
  networkId: string;
}

export interface ConnectedWallet {
  /** "local" = seed-based facade (undeployed dev); "extension" = browser DApp connector (preview+). */
  kind: "local" | "extension";
  seed: string;
  networkId: string;
  unshieldedAddress: string;
  /** Raw coinPublicKey hex (what MidnightLocal exposes). */
  shieldedAddress?: string;
  /** Human-readable Midnight shielded address (Bech32m, "mn_shield-addr_…"). */
  shieldedAddressBech32?: string;
  dustAddress?: string;
  /** @midnight-ntwrk/wallet-sdk-facade WalletFacade (submit/balance/prove/state). LOCAL only. */
  walletFacade?: unknown;
  /** Raw WalletResult from @effectstream/midnight-contracts (secret keys, etc.). LOCAL only. */
  walletResult?: unknown;
  /** The extension's ConnectedAPI (@midnight-ntwrk/dapp-connector-api). EXTENSION only. */
  connectorApi?: unknown;
  /** Human label of the connected extension wallet (e.g. "Lace"). EXTENSION only. */
  walletLabel?: string;
  /** Shielded coin/encryption public keys (hex) from the connector. EXTENSION only — used to
      build the wallet-provider adapter (no secret keys are ever exposed). */
  coinPublicKey?: string;
  encryptionPublicKey?: string;
}

/** A browser-extension wallet the user can connect to (discovered from window.midnight). */
export interface ExtensionWalletOption {
  name: string;
  icon: string;
}

/**
 * Browser-extension Midnight wallets currently injected (window.midnight), via
 * @effectstream/wallets MidnightConnector discovery. Empty when none are installed.
 */
export async function listExtensionWallets(): Promise<ExtensionWalletOption[]> {
  try {
    const { allInjectedWallets, WalletMode } = await import("@effectstream/wallets");
    const all = await allInjectedWallets({ signatureSupport: true, transactionSupport: true });
    const opts = (all as any)[WalletMode.Midnight] ?? [];
    return opts.map((o: any) => ({ name: String(o?.metadata?.name ?? ""), icon: String(o?.metadata?.icon ?? "") }))
      .filter((o: ExtensionWalletOption) => o.name);
  } catch {
    return [];
  }
}

/**
 * Connect a browser-extension (DApp connector) wallet via @effectstream/wallets. The connector
 * exposes a ConnectedAPI (getShieldedAddresses / balances / makeIntent / getProvingProvider /
 * submitTransaction) — NOT the local facade's secret keys. Identity + balances work here; the
 * buy/faucet write flows are adapted onto the connector separately (Phase 2).
 */
export async function connectExtensionWallet(networkId: string, walletName?: string): Promise<ConnectedWallet> {
  const { walletLogin, WalletMode } = await import("@effectstream/wallets");
  const res = await walletLogin({
    mode: WalletMode.Midnight,
    networkId,
    ...(walletName ? { preference: { name: walletName } } : {}),
  } as any);
  if (!(res as any)?.success) {
    throw new Error((res as any)?.errorMessage ?? "extension wallet connect failed");
  }
  const provider = (res as any).result.provider;
  const api = provider.getConnection().api; // ConnectedAPI
  const label = provider.getConnection().metadata?.name ?? walletName ?? "wallet";
  const shielded = await api.getShieldedAddresses();
  // The connector's shieldedCoinPublicKey/shieldedEncryptionPublicKey aren't necessarily the raw
  // 32-byte hex the prover's encryptionPublicKeyResolver compares against (often bech32). The
  // RELIABLE source is the bech32 shieldedAddress, which encodes BOTH keys — decode it to the
  // canonical hex coin/encryption keys so self-mints resolve (recipient == wallet coin pk).
  let coinPkHex = String(shielded?.shieldedCoinPublicKey ?? "");
  let encPkHex = String(shielded?.shieldedEncryptionPublicKey ?? "");
  try {
    const decoded = ShieldedAddress.codec.decode(networkId as never, MidnightBech32m.parse(shielded.shieldedAddress));
    coinPkHex = decoded.coinPublicKeyString();
    encPkHex = decoded.encryptionPublicKeyString();
  } catch (e) {
    console.warn("[wallet] could not decode shielded address bech32; using connector keys as-is:", e);
  }
  return {
    kind: "extension",
    seed: "",
    networkId,
    unshieldedAddress: (res as any).result.walletAddress ?? "",
    shieldedAddress: coinPkHex,
    shieldedAddressBech32: shielded?.shieldedAddress,
    connectorApi: api,
    walletLabel: label,
    coinPublicKey: coinPkHex,
    encryptionPublicKey: encPkHex,
  };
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
  // Proving runs against our proof server. When VITE_PROOF_PROXY is set (docker/preview), the
  // served proofServerUri isn't browser-reachable (and a direct call would hit CORS), so route
  // proving through the same-origin /proof proxy. On undeployed dev the served URL is reachable.
  const proofProxy = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_PROOF_PROXY;
  const proofServer =
    proofProxy && typeof window !== "undefined" ? `${window.location.origin}${proofProxy}` : c.proofServerUri;
  return {
    contractAddress: c.contractAddress,
    indexer: c.indexerUri,
    indexerWS: c.indexerWsUri,
    proofServer,
    nodeUri: c.nodeUri,
    networkId: c.networkId,
  };
}

/**
 * Bring up a full local Midnight wallet from a (generated or provided) seed,
 * connected to the live indexer/node/proof-server. Returns the facade + addresses.
 * The node RPC isn't in /api/midnight/config, so it's supplied separately (defaults
 * to the local dev node on :9944).
 */
/** A random 32-byte seed as hex (browser crypto). */
function randomHexSeed(bytes = 32): string {
  const b = new Uint8Array(bytes);
  (globalThis.crypto as Crypto).getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export async function connectLocalWallet(
  cfg: MidnightConfig,
  opts: {
    seed?: string;
    nodeUrl?: string;
    syncMode?: "all" | "dust-only";
    /** Cached shielded+dust state to RESTORE (resume sync) instead of scanning from genesis. */
    cachedState?: CachedWalletState;
  } = {},
): Promise<ConnectedWallet> {
  // Lazily pull in the heavy wallet-sdk (WASM) only on the build path.
  const { buildWalletFacadeCached } = await import("./facade.ts");
  const seed = opts.seed ?? randomHexSeed();
  const built = await buildWalletFacadeCached(
    {
      indexer: cfg.indexer,
      indexerWS: cfg.indexerWS,
      node: opts.nodeUrl ?? cfg.nodeUri ?? "http://127.0.0.1:9944",
      proofServer: cfg.proofServer,
    },
    seed,
    cfg.networkId,
    opts.cachedState,
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const coinPkHex = String((built.zswapSecretKeys as any).coinPublicKey ?? "").replace(/^0x/, "");
  return {
    kind: "local",
    seed,
    networkId: cfg.networkId,
    unshieldedAddress: built.unshieldedAddress,
    shieldedAddress: coinPkHex,
    shieldedAddressBech32: toBech32mShieldedAddress(built, cfg.networkId),
    dustAddress: built.dustAddress,
    walletFacade: built.wallet,
    walletResult: built,
  };
}
