// Real injected browser wallet (Lace) via the Midnight DApp connector — the buyer's
// wallet-first path. The wallet (window.midnight[…]) does coin selection + proving
// internally; the buyer's secret keys never leave it. We use `makeIntent({payFees:false})`
// to build an intentionally-UNBALANCED, fee-less ZSwap offer:
//   - BUY:    spend NIGHT, want self-addressed TOKENX (the operator's `exchange` mints it).
//   - CANCEL: spend TOKENX, want self-addressed NIGHT back (the contract's `cancel` refunds).
// makeIntent returns a PROVEN, BOUND ("binding") tx — exactly the wire form the node
// validates (deserialize "binding") and the operator merges binding⊕binding into the
// gated circuit. The result is returned as hex, ready to POST to /sync/api/offers.
//
// The published @effectstream/wallets exposes only the LOCAL connector, so we talk to the
// injected wallet through window.midnight directly (the same thin contract its
// MidnightConnector wraps): each entry is an InitialAPI whose connect(networkId) yields the
// ConnectedAPI. Types are inlined to avoid a hard dependency on @midnight-ntwrk/dapp-connector-api.

import { NIGHT_COLOR, tokenXColor } from "../core/index.ts";

/** A token type as makeIntent expects it: the hex-encoded raw token type (RawTokenType). */
type RawTokenHex = string;

interface DesiredInput {
  kind: "shielded" | "unshielded";
  type: RawTokenHex;
  value: bigint;
}
interface DesiredOutput extends DesiredInput {
  /** Bech32m address matching the token kind + network id. */
  recipient: string;
}

/** The subset of the DApp connector's ConnectedAPI we use. */
export interface ConnectorAPI {
  makeIntent(
    desiredInputs: DesiredInput[],
    desiredOutputs: DesiredOutput[],
    options: { intentId: number | "random"; payFees: boolean },
  ): Promise<{ tx: string }>;
  getShieldedAddresses(): Promise<{
    shieldedAddress: string;
    shieldedCoinPublicKey: string;
    shieldedEncryptionPublicKey: string;
  }>;
  getUnshieldedAddress(): Promise<{ unshieldedAddress: string }>;
  getShieldedBalances(): Promise<Record<RawTokenHex, bigint>>;
  submitTransaction(tx: string): Promise<void>;
}

/** A wallet's InitialAPI, injected under window.midnight[key]. */
interface InitialApiLike {
  rdns?: string;
  name?: string;
  icon?: string;
  apiVersion?: string;
  connect(networkId: string): Promise<ConnectorAPI>;
}

export interface InjectedWalletOption {
  /** Stable id (rdns, falling back to the registry key) — pass to connectInjectedWallet. */
  name: string;
  displayName: string;
  icon?: string;
}

export interface InjectedWallet {
  kind: "injected";
  api: ConnectorAPI;
  /** Bech32m shielded address — recipient for self-addressed outputs + offer matching. */
  shieldedAddress: string;
  /** Bech32m unshielded address — recipient for the operator's simple NIGHT faucet transfer. */
  unshieldedAddress: string;
  walletName: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function midnightRegistry(): Record<string, InitialApiLike> {
  // window === globalThis in the browser; guard so a non-browser import can't throw.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  return (g.window?.midnight ?? g.midnight ?? {}) as Record<string, InitialApiLike>;
}

function isInitialApi(api: unknown): api is InitialApiLike {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const a = api as any;
  return !!a && typeof a.connect === "function" && typeof a.apiVersion === "string";
}

/** The injected Midnight wallets currently available (window.midnight), for the connect menu. */
export function listInjectedWallets(): InjectedWalletOption[] {
  const out: InjectedWalletOption[] = [];
  for (const [key, api] of Object.entries(midnightRegistry())) {
    if (!isInitialApi(api)) continue;
    const name = api.rdns?.trim() || key;
    out.push({ name, displayName: api.name?.trim() || name, icon: api.icon });
  }
  return out;
}

/** True if at least one compatible injected Midnight wallet is present. */
export function hasInjectedWallet(): boolean {
  return listInjectedWallets().length > 0;
}

/**
 * Connect an injected wallet for `networkId`, by stable name (rdns) or the first available.
 * Returns the live ConnectedAPI + the wallet's bech32m shielded address.
 */
export async function connectInjectedWallet(networkId: string, walletName?: string): Promise<InjectedWallet> {
  const entries = Object.entries(midnightRegistry()).filter(([, a]) => isInitialApi(a)) as [string, InitialApiLike][];
  if (entries.length === 0) {
    throw new Error("No Midnight browser wallet found — install the Lace (Midnight) extension and reload.");
  }
  let chosenKey: string | undefined;
  let chosen: InitialApiLike | undefined;
  if (walletName) {
    const hit = entries.find(([key, a]) => (a.rdns?.trim() || key) === walletName);
    if (!hit) throw new Error(`Midnight wallet "${walletName}" not found`);
    [chosenKey, chosen] = hit;
  } else {
    [chosenKey, chosen] = entries[0];
  }
  const api = await chosen.connect(networkId);
  const { shieldedAddress } = await api.getShieldedAddresses();
  if (!shieldedAddress) throw new Error("wallet did not return a shielded address");
  const { unshieldedAddress } = await api.getUnshieldedAddress();
  return { kind: "injected", api, shieldedAddress, unshieldedAddress, walletName: chosen.rdns?.trim() || chosenKey };
}

/** Normalize a connector tx string (hex or base64) to lowercase hex (no 0x) for POSTing. */
function connectorTxToHex(tx: string): string {
  const isHex = /^(0x)?[0-9a-fA-F]+$/.test(tx) && tx.replace(/^0x/, "").length % 2 === 0;
  if (isHex) return tx.replace(/^0x/, "").toLowerCase();
  // base64 → hex
  const bin = atob(tx);
  let hex = "";
  for (let i = 0; i < bin.length; i++) hex += bin.charCodeAt(i).toString(16).padStart(2, "0");
  return hex;
}

/**
 * BUY offer via the connected wallet: an unbalanced, fee-less ZSwap spending `totalNight`
 * NIGHT and wanting `totalToken` TOKENX to the buyer's own shielded address. Returns the
 * proven, bound offer as hex (POST to /sync/api/offers).
 */
export async function buildBuyOfferViaConnector(
  w: InjectedWallet,
  contractAddress: string,
  totalToken: bigint,
  totalNight: bigint,
): Promise<string> {
  const { tx } = await w.api.makeIntent(
    [{ kind: "shielded", type: NIGHT_COLOR as RawTokenHex, value: totalNight }],
    [{ kind: "shielded", type: tokenXColor(contractAddress) as RawTokenHex, value: totalToken, recipient: w.shieldedAddress }],
    { intentId: 1, payFees: false },
  );
  return connectorTxToHex(tx);
}

/**
 * CANCEL/refund offer — the mirror of buy: spend `tokens` TOKENX, want `night` NIGHT back to
 * the buyer. The contract's `cancel` circuit fills it. Returns the proven, bound offer as hex.
 */
export async function buildCancelOfferViaConnector(
  w: InjectedWallet,
  contractAddress: string,
  tokens: bigint,
): Promise<string> {
  // CANCEL/refund offer: provide `tokens` TOKENX as a ZSwap INPUT only — there is NO NIGHT output
  // here. The contract's `cancel` circuit receives the TOKENX and sends the NIGHT refund from its
  // vault to the buyer's coin key (a buyer-side NIGHT output would double-count). The wallet may
  // note the intent has no self-output; that's expected — the refund arrives via the merged call.
  const { tx } = await w.api.makeIntent(
    [{ kind: "shielded", type: tokenXColor(contractAddress) as RawTokenHex, value: tokens }],
    [],
    { intentId: 1, payFees: false },
  );
  return connectorTxToHex(tx);
}

/** Read the connected wallet's NIGHT + TOKENX(contract) shielded balances. */
export async function readInjectedHoldings(
  w: InjectedWallet,
  contractAddress: string,
): Promise<{ night: bigint; tokens: bigint }> {
  const balances = await w.api.getShieldedBalances();
  const night = balances[NIGHT_COLOR as RawTokenHex] ?? 0n;
  const tokens = balances[tokenXColor(contractAddress) as RawTokenHex] ?? 0n;
  return { night: BigInt(night), tokens: BigInt(tokens) };
}
