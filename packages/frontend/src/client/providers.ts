// Browser-side Midnight provider stack + contract reads, modeled on
// ~/effectstream-b/templates/zswap-da. Two entry points:
//   - readContractLedger(cfg): no wallet — just the indexer, to decode the contract's
//     real ledger in the browser (the cheapest proof the SDK works client-side).
//   - buildBrowserProviders(wallet, cfg): the full stack (FetchZkConfigProvider +
//     httpClientProofProvider + indexerPublicDataProvider + levelPrivateStateProvider +
//     the local wallet as walletProvider/midnightProvider) for findDeployedContract +
//     callTx writes. Proving runs on the proof server; the browser coordinates.
//
// Heavy SDK — only ever lazy-imported in chain mode.

import { setNetworkId } from "@midnight-ntwrk/midnight-js-network-id";
import { indexerPublicDataProvider } from "@midnight-ntwrk/midnight-js-indexer-public-data-provider";
import { httpClientProofProvider } from "@midnight-ntwrk/midnight-js-http-client-proof-provider";
import { FetchZkConfigProvider } from "@midnight-ntwrk/midnight-js-fetch-zk-config-provider";
import { levelPrivateStateProvider } from "@midnight-ntwrk/midnight-js-level-private-state-provider";
import { CompiledContract } from "@midnight-ntwrk/compact-js";
import { findDeployedContract } from "@midnight-ntwrk/midnight-js-contracts";
import * as PreorderContract from "@midnight-preorder/contract-preorder/contract";
import { witnesses } from "@midnight-preorder/contract-preorder";
import type { ConnectedWallet, MidnightConfig } from "./wallet";

export const PRESALE_PRIVATE_STATE_ID = "presale-private-state";
/** Buyer private state: zero secrets (cancel + post-90% exchange need no auth). */
const buyerPrivateState = () => ({ intermediarySecret: new Uint8Array(32), ownerSecret: new Uint8Array(32) });

export interface LedgerSummary {
  price: string;
  targetTokens: string;
  threshold90: string;
  tokensSold: string;
  nightReceived: string;
  exchangeCount: string;
  cancelCount: string;
  nightMode: string;
  tokenName: string;
  status: string;
}

const s = (v: unknown): string => (typeof v === "bigint" ? v.toString() : String(v));

/** Read + decode the presale contract's on-chain ledger directly from the indexer
    (no wallet needed). Proves the browser SDK can read our real contract. */
export async function readContractLedger(cfg: MidnightConfig): Promise<LedgerSummary | null> {
  setNetworkId(cfg.networkId as never);
  const pub = indexerPublicDataProvider(cfg.indexer, cfg.indexerWS);
  const state = await pub.queryContractState(cfg.contractAddress);
  if (!state) return null;
  const l = PreorderContract.ledger(state.data) as Record<string, unknown>;
  return {
    price: s(l.price),
    targetTokens: s(l.targetTokens),
    threshold90: s(l.threshold90),
    tokensSold: s(l.tokensSold),
    nightReceived: s(l.nightReceived),
    exchangeCount: s(l.exchangeCount),
    cancelCount: s(l.cancelCount),
    nightMode: s(l.nightMode),
    tokenName: String(l.tokenName ?? ""),
    status: s(l.status),
  };
}

/** Full provider stack for the connected local wallet (used by the write path). */
export function buildBrowserProviders(wallet: ConnectedWallet, cfg: MidnightConfig) {
  setNetworkId(cfg.networkId as never);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const wr = wallet.walletResult as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const facade = wallet.walletFacade as any;

  // Turn the local WalletFacade into a WalletProvider & MidnightProvider — the same
  // shape midnight-js expects (see effectstream chains/midnight-contracts/providers.ts).
  const adapter = {
    getCoinPublicKey: () => wr.zswapSecretKeys.coinPublicKey,
    getEncryptionPublicKey: () => wr.zswapSecretKeys.encryptionPublicKey,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async balanceTx(tx: any, ttl?: Date) {
      const bound = tx.bind();
      const recipe = await facade.balanceFinalizedTransaction(
        bound,
        { shieldedSecretKeys: wr.zswapSecretKeys, dustSecretKey: wr.dustSecretKey },
        { ttl: ttl ?? new Date(Date.now() + 60 * 60 * 1000) },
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

/** Join the deployed presale contract client-side: full provider stack +
    findDeployedContract. Returns the contract handle (its `callTx` carries the
    exchange/cancel/withdraw circuits). No funds needed to join. */
export async function joinContract(wallet: ConnectedWallet, cfg: MidnightConfig) {
  setNetworkId(cfg.networkId as never);
  const providers = buildBrowserProviders(wallet, cfg);
  const compiledContract = CompiledContract.make(
    "contract-preorder",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (PreorderContract as any).Contract,
  ).pipe(
    CompiledContract.withWitnesses(witnesses as never),
    // Browser fetches ZK assets via FetchZkConfigProvider; this path just satisfies the API.
    CompiledContract.withCompiledFileAssets("./"),
  );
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

/** Client-side exchange via the standard callTx path. SIGNAL TEST: tells us whether
    midnight-js handles the mint+receive in one segment, or fails with EffectsCheckFailure
    (in which case we must port the harness's guaranteed-only construction). */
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
