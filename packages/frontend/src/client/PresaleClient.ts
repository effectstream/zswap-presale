// The seam between the UI and the presale backend.
//
// Today the only implementation is `HarnessClient` (POSTs to the test harness on
// :3340, all server-side). A future `ChainClient` will back the same interface with
// a real wallet (dapp-connector-api) + client-side build/prove + the operator
// intermediary. The UI talks ONLY to this interface (via `usePresaleClient()`), so
// swapping implementations is a provider change, not a component rewrite.

import type {
  CancelResult,
  CreateWalletBody,
  DeployBody,
  DeployResult,
  ExchangeResult,
  FundWalletBody,
  HarnessState,
  OffersBuildBody,
  OffersBuildResult,
  ProgressEvent,
  WalletsBatchBody,
  WalletsBatchResult,
  WithdrawResult,
} from "../types";
import type { TrackedCampaign } from "./syncApi";

export interface PresaleClient {
  // ── reads ──────────────────────────────────────────────────────────────────
  /** Full lifecycle snapshot (campaign + wallets + offers + history). Polled. */
  getState(signal?: AbortSignal): Promise<HarnessState>;
  /** Subscribe to a progress stream; returns an unsubscribe fn. */
  subscribeEvents(onEvent: (e: ProgressEvent) => void, onError?: (e: Event) => void): () => void;

  // ── multi-presale registry (the sync-node tracks all of these) ───────────────
  /** Every campaign the node has indexed — the STM boot contract + user-tracked ones. */
  listCampaigns(signal?: AbortSignal): Promise<TrackedCampaign[]>;
  /** Register a contract address to track (throws with a reason if it's not a valid presale). */
  trackContract(address: string): Promise<TrackedCampaign>;

  // ── buyer actions ────────────────────────────────────────────────────────────
  /** Build NIGHT→TOKENX offers (pre-90% they wait for the intermediary batch). */
  buildOffers(body?: OffersBuildBody): Promise<OffersBuildResult>;
  /** Execute pending exchange offers (intermediary batch, or post-90% self-serve). */
  exchange(walletIds?: string[]): Promise<ExchangeResult>;
  /** Return TOKENX → NIGHT refund (sale must be open). */
  cancel(walletIds?: string[]): Promise<CancelResult>;

  // ── operator / simulation actions ───────────────────────────────────────────
  /** Deploy (or re-deploy) the presale contract. */
  deploy(body: DeployBody): Promise<DeployResult>;
  /** Owner drains the vault (released mode, after lock). */
  withdraw(): Promise<WithdrawResult>;
  /** Test-harness only: create + fund simulated buyers. Optional — unsupported by a real wallet client. */
  walletsBatch?(body: WalletsBatchBody): Promise<WalletsBatchResult>;
  /** Test-harness only: create one wallet. Optional. */
  createWallet?(body?: CreateWalletBody): Promise<unknown>;
  /** Test-harness only: top a wallet up with NIGHT. Optional. */
  fundWallet?(id: string, body: FundWalletBody): Promise<unknown>;

  /** Chain mode only: bring up a real Midnight wallet (lazy-loads the heavy SDK). */
  connectWallet?(opts?: { seed?: string }): Promise<unknown>;
  /** Chain mode only: read + decode the contract ledger directly via the browser SDK. */
  readChainLedger?(): Promise<unknown>;
  /** Chain mode only: connect a wallet + join the deployed contract (findDeployedContract). */
  joinContract?(opts?: { seed?: string }): Promise<unknown>;
  /** Chain mode only: signal test for a client-side callTx.exchange. */
  tryExchange?(opts?: { seed?: string; totalToken?: number }): Promise<unknown>;
  /** Buyer purchase — build + prove + submit a client-side exchange of `qty` against
      `contractAddress` (defaults to the boot contract when omitted). Gate-free /
      post-90% only; pre-90% gated sales settle via the operator batch. */
  buy(qty: number, contractAddress?: string): Promise<unknown>;
  /** Buyer commit/buy: build the buyer's OWN unbalanced NIGHT→TOKENX offer with the
      connected wallet (Lace makeIntent) and POST it to the sync node (POST /sync/api/offers).
      The operator settles it — batched while gated (pre-90%), immediately once ungated.
      Chain mode only. */
  postOffer?(qty: number, contractAddress?: string): Promise<unknown>;
  /** Buyer refund: build a CANCEL offer (TOKENX → NIGHT) with the connected wallet and POST
      it; the operator settles it immediately via the contract's `cancel` circuit. Injected
      (Lace) wallet only. Chain mode only. */
  postCancel?(qty: number, contractAddress?: string): Promise<unknown>;
}
