// Browser-side Midnight provider stack + contract reads. Two entry points:
//   - readContractLedger(cfg): no wallet — decode the contract's ledger via the indexer.
//   - buildBrowserProviders(wallet, cfg): the full stack (FetchZkConfigProvider +
//     httpClientProofProvider + indexerPublicDataProvider + levelPrivateStateProvider +
//     the local wallet as walletProvider/midnightProvider) for findDeployedContract +
//     callTx writes. Proving runs on the proof server; the browser coordinates.

import { setNetworkId } from "@midnight-ntwrk/midnight-js-network-id";
import { indexerPublicDataProvider } from "@midnight-ntwrk/midnight-js-indexer-public-data-provider";
import { httpClientProofProvider } from "@midnight-ntwrk/midnight-js-http-client-proof-provider";
import { FetchZkConfigProvider } from "@midnight-ntwrk/midnight-js-fetch-zk-config-provider";
import { levelPrivateStateProvider } from "@midnight-ntwrk/midnight-js-level-private-state-provider";
import { findDeployedContract } from "@midnight-ntwrk/midnight-js-contracts";
import { compilePresaleContract, PRESALE_PRIVATE_STATE_ID, queryLedger } from "../core/index.ts";
import type { ConnectedWallet, MidnightConfig } from "./wallet.ts";

export { PRESALE_PRIVATE_STATE_ID } from "../core/index.ts";
/** Buyer private state: zero secrets (cancel + post-90% exchange need no auth). */
const buyerPrivateState = () => ({ intermediarySecret: new Uint8Array(32), ownerSecret: new Uint8Array(32) });

export interface LedgerSummary {
  price: string;
  decimals: string;
  scale: string;
  targetTokens: string;
  threshold90: string;
  tokensSold: string;
  nightReceived: string;
  exchangeCount: string;
  cancelCount: string;
  nightMode: string;
  tokenName: string;
  tokenSymbol: string;
  status: string;
  /** The tokenswap contract address (64-hex) whose token (USDMx) the presale is paid in.
      Buyers derive the USDMx payment color = tokenXColor(tokenswapAddress) from this. */
  tokenswapAddress: string;
}

const s = (v: unknown): string => (typeof v === "bigint" ? v.toString() : String(v));
const hex = (b: unknown): string =>
  b instanceof Uint8Array ? Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("") : String(b ?? "");

/** Read + decode the presale contract's on-chain ledger directly from the indexer. */
export async function readContractLedger(cfg: MidnightConfig): Promise<LedgerSummary | null> {
  const l = await queryLedger(
    { indexer: cfg.indexer, indexerWS: cfg.indexerWS, networkId: cfg.networkId },
    cfg.contractAddress,
  );
  if (!l) return null;
  return {
    price: s(l.price),
    decimals: s(l.decimals ?? 0n),
    scale: s(l.scale ?? 1n),
    targetTokens: s(l.targetTokens),
    threshold90: s(l.threshold90),
    tokensSold: s(l.tokensSold),
    nightReceived: s(l.nightReceived),
    exchangeCount: s(l.exchangeCount),
    cancelCount: s(l.cancelCount),
    nightMode: s(l.nightMode),
    tokenName: String(l.tokenName ?? ""),
    tokenSymbol: String(l.tokenSymbol ?? ""),
    status: s(l.status),
    tokenswapAddress: hex(l.tokenswapAddr),
  };
}

/** Full provider stack for the connected local wallet (used by the write path). */
export function buildBrowserProviders(wallet: ConnectedWallet, cfg: MidnightConfig) {
  // The write path (buy/commit/faucet) is built on the local seed facade's secret keys +
  // manual offer construction, which a browser-extension wallet doesn't expose. Driving those
  // flows through the connector (makeIntent/getProvingProvider) is a separate phase — fail
  // clearly here rather than crashing on the missing facade.
  if (wallet.kind === "extension") {
    throw new Error(
      "Buying/faucet via a browser-extension wallet isn't supported yet — connecting + viewing balances works; transacting is coming soon.",
    );
  }
  setNetworkId(cfg.networkId as never);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const wr = wallet.walletResult as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const facade = wallet.walletFacade as any;

  // Turn the local WalletFacade into a WalletProvider & MidnightProvider — the shape
  // midnight-js expects (see effectstream chains/midnight-contracts/providers.ts).
  const adapter = {
    getCoinPublicKey: () => wr.zswapSecretKeys.coinPublicKey,
    getEncryptionPublicKey: () => wr.zswapSecretKeys.encryptionPublicKey,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async balanceTx(tx: any, ttl?: Date) {
      const bound = tx.bind();
      const recipe = await facade.balanceFinalizedTransaction(
        bound,
        { shieldedSecretKeys: wr.zswapSecretKeys, dustSecretKey: wr.dustSecretKey },
        // Balance ALL token kinds (dust + shielded + UNSHIELDED) — the tokenswap deposit's
        // receiveUnshielded needs the wallet's unshielded TOKENX input added + signed.
        { ttl: ttl ?? new Date(Date.now() + 60 * 60 * 1000), tokenKindsToBalance: "all" },
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const signed = await facade.signRecipe(recipe, (payload: any) => wr.unshieldedKeystore.signData(payload));
      return facade.finalizeRecipe(signed);
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    submitTx: (tx: any) => facade.submitTransaction(tx),
  };

  const zkConfigProvider = new FetchZkConfigProvider(window.location.origin, fetch.bind(window));
  return {
    privateStateProvider: levelPrivateStateProvider({
      privateStateStoreName: "presale-private-state",
      privateStoragePasswordProvider: async () => "EffectstreamStorage1!",
      accountId: wallet.shieldedAddress ?? wallet.unshieldedAddress,
    } as never),
    publicDataProvider: indexerPublicDataProvider(cfg.indexer, cfg.indexerWS),
    zkConfigProvider,
    proofProvider: httpClientProofProvider(cfg.proofServer, zkConfigProvider),
    walletProvider: adapter,
    midnightProvider: adapter,
  };
}

/** Hex-serialize a ledger tx for the connector (DApp-connector) boundary. PLAIN hex, NO "0x"
    prefix — the wallet decodes with Buffer.from(str, "hex"), which yields empty bytes on a "0x…"
    string (the 'x' is not a hex digit) → "expected header tag …, got ''". */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const txToHex = (tx: any): string =>
  Array.from(tx.serialize() as Uint8Array, (x: number) => x.toString(16).padStart(2, "0")).join("");

/**
 * Connector-backed provider stack for an EXTENSION wallet (DApp connector). It can BUILD the
 * unproven contract call (public keys + indexer + private state), then delegate prove / balance
 * / submit to the extension — which holds the secret keys and adds the buyer's coin inputs +
 * outputs + DUST itself. No secret keys are ever exposed.
 *
 * FIRST CUT: the three connector calls below (prove → balanceUnsealedTransaction →
 * submitTransaction) can only be validated against a REAL extension (not headless), so the exact
 * prove() signature + the serialize/deserialize across the boundary are the likely iteration points.
 */
export function buildConnectorProviders(wallet: ConnectedWallet, cfg: MidnightConfig) {
  setNetworkId(cfg.networkId as never);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const api = wallet.connectorApi as any;
  if (!api) throw new Error("no connector API on the extension wallet");
  const zkConfigProvider = new FetchZkConfigProvider(window.location.origin, fetch.bind(window));
  // Minimal wallet provider — public keys only — enough to BUILD the unproven call.
  const walletProvider = {
    getCoinPublicKey: () => wallet.coinPublicKey,
    getEncryptionPublicKey: () => wallet.encryptionPublicKey,
  };
  return {
    api,
    zkConfigProvider,
    publicDataProvider: indexerPublicDataProvider(cfg.indexer, cfg.indexerWS),
    privateStateProvider: levelPrivateStateProvider({
      privateStateStoreName: "presale-private-state",
      privateStoragePasswordProvider: async () => "EffectstreamStorage1!",
      accountId: wallet.shieldedAddress ?? wallet.unshieldedAddress,
    } as never),
    walletProvider,
    midnightProvider: walletProvider,
    /**
     * Prove an unproven ledger tx. `getProvingProvider` is only in the newer DApp-connector API
     * (v4.0.1+); older Lace builds don't expose it ("api.getProvingProvider is not a function").
     * A self-contained call (mint/claim) carries no wallet-secret witness, so we can prove it via
     * OUR proof server instead — same path the built-in wallet uses — making this version-tolerant.
     * Prefer the wallet's prover when available (keeps proving in the wallet); else fall back.
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async prove(unproven: any) {
      if (typeof api.getProvingProvider === "function") {
        const pp = await api.getProvingProvider(zkConfigProvider);
        // Ledger's Transaction.prove(provider, costModel) needs BOTH args — the same way the
        // http-client proof provider does it (CostModel.initialCostModel()). Omitting the cost
        // model surfaces as "expected instance of _CostModel" from the WASM binding.
        const { CostModel } = await import("@midnight-ntwrk/ledger-v8");
        return unproven.prove(pp, CostModel.initialCostModel());
      }
      console.warn("[wallet] api.getProvingProvider absent (older wallet API) — proving via our proof server");
      return httpClientProofProvider(cfg.proofServer, zkConfigProvider).proveTx(unproven);
    },
    /**
     * Let the wallet fold the buyer's coin legs (e.g. the USDMx input + the received-token output
     * + change) to balance the SHIELDED tokens, but DO NOT pay fees (payFees:false) — so the tx
     * stays unbound and our batcher can add DUST + bind + submit (the buyer never pays DUST). Returns
     * the balanced tx as a hex string (wallet format, no "0x"). HYPOTHESIS: payFees:false leaves the
     * tx PreBinding; if the wallet binds it anyway, the batcher's unbound-deserialize will reject it
     * and we switch to payFees:true + submitTransaction (buyer-pays-DUST).
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async balanceTokensNoDust(provenTx: any): Promise<string> {
      const { tx } = await api.balanceUnsealedTransaction(txToHex(provenTx), { payFees: false });
      return tx;
    },
    /** Fallback: wallet balances + pays DUST + submits directly (buyer pays fees). */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async balanceAndSubmit(provenTx: any): Promise<string> {
      const { tx: balanced } = await api.balanceUnsealedTransaction(txToHex(provenTx), { payFees: true });
      await api.submitTransaction(balanced);
      return "(submitted via extension wallet)";
    },
  };
}

/** Join the deployed presale contract client-side: full provider stack +
    findDeployedContract. Returns the contract handle (its `callTx` carries the
    exchange/cancel/withdraw circuits). No funds needed to join. */
export async function joinContract(wallet: ConnectedWallet, cfg: MidnightConfig) {
  setNetworkId(cfg.networkId as never);
  const providers = buildBrowserProviders(wallet, cfg);
  const compiledContract = compilePresaleContract();
  const contract = await findDeployedContract(providers, {
    contractAddress: cfg.contractAddress,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    compiledContract: compiledContract as any,
    privateStateId: PRESALE_PRIVATE_STATE_ID,
    initialPrivateState: buyerPrivateState(),
  });
  return { contract, providers };
}

const big = (v: unknown): string => (typeof v === "bigint" ? v.toString() : String(v ?? ""));

/** Client-side exchange via the standard callTx path. SIGNAL TEST only — the real buy
    path uses the guaranteed-only construction in ./exchange.ts. */
export async function exchangeClientSide(
  wallet: ConnectedWallet,
  cfg: MidnightConfig,
  totalToken: bigint,
  totalNight: bigint,
) {
  const { contract } = await joinContract(wallet, cfg);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tx = await (contract as any).callTx.exchange(totalToken, totalNight);
  return {
    txId: big(tx?.public?.txId),
    txHash: big(tx?.public?.txHash),
    blockHeight: big(tx?.public?.blockHeight),
  };
}
