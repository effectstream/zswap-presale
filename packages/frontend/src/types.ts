// Types mirroring the preorder test-harness HTTP API contract (base /api, JSON).
// The harness performs all Midnight/ZSwap/wallet operations server-side; the browser
// only consumes these shapes.

/** Campaign status codes as emitted by the on-chain contract. */
export type CampaignStatus = 0 | 1 | 2; // 0=open, 1=complete, 2=failed

export interface Campaign {
  price: number;
  targetTickets: number;
  ticketsMinted: number;
  nightReceived: number;
  settlements: number;
  ticketsRedeemed: number;
  status: CampaignStatus;
  vaultValue: number;
  /** Human-readable name of the minted ticket (e.g. "Ticket-Batata"). Optional —
   *  the harness may not return it yet; the UI falls back to "Ticket(s)". */
  ticketName?: string;
  /** Human-readable name of the redeemable token (e.g. "Batata"). Optional —
   *  falls back to "Token(s)". */
  tokenName?: string;
}

export type WalletRole = "master" | "buyer" | "funder";

export interface Wallet {
  id: string;
  label: string;
  role: WalletRole;
  shieldedAddress: string;
  night: number;
  tickets: number;
  tokens: number;
  /** funders/master only: whether the wallet holds DUST (can submit / pay fees). */
  hasDust?: boolean;
}

export type OfferKind = "settle" | "redeem";
export type OfferStatus = "pending" | "settled";

export interface Offer {
  id: string;
  walletId: string;
  tickets: number;
  night: number;
  kind: OfferKind;
  status: OfferStatus;
}

export interface Settlement {
  id: string;
  buyers: number;
  totalToken: number;
  totalNight: number;
  blockHash: string;
  at: number;
}

export interface Redemption {
  id: string;
  buyers: number;
  totalTicket: number;
  blockHash: string;
  at: number;
}

/** GET /api/state */
export interface HarnessState {
  contractAddress: string | null;
  /** null until a campaign is deployed (the harness returns null pre-deploy). */
  campaign: Campaign | null;
  wallets: Wallet[];
  offers: Offer[];
  settlements: Settlement[];
  redemptions: Redemption[];
}

// ── Request / response shapes for the action endpoints ──────────────────────

export interface DeployBody {
  price?: number;
  target?: number;
  /** Optional campaign names forwarded to the deploy call. The harness uses them
   *  to label the minted ticket / redeemable token; ignored if not yet supported. */
  ticketName?: string;
  tokenName?: string;
}
export interface DeployResult {
  contractAddress: string;
}

export interface WalletsBatchBody {
  count: number;
  minTickets: number;
  maxTickets: number;
}
export interface WalletsBatchResult {
  wallets: Array<{ id: string; label: string; tickets: number; night: number }>;
}

export interface CreateWalletBody {
  count?: number;
  label?: string;
}

export interface FundWalletBody {
  night: number;
}

export interface OffersBuildBody {
  walletIds?: string[];
}
export interface OffersBuildResult {
  offers: Offer[];
}

export interface SettleBatch {
  buyers: number;
  totalToken: number;
  totalNight: number;
  blockHash: string;
}
export interface SettleResult {
  batches: SettleBatch[];
}

export interface RedeemBody {
  walletIds?: string[];
}
export interface RedeemBatch {
  buyers: number;
  totalTicket: number;
  blockHash: string;
}
export interface RedeemResult {
  batches: RedeemBatch[];
}

/** A single SSE progress event from GET /api/events. */
export interface ProgressEvent {
  type: string;
  msg?: string;
  [key: string]: unknown;
}

// ── Block-sizing constants (see docs/SIZING.md) ─────────────────────────────
// A settlement tx must fit in one block: the measured hard ceiling is 18 buyer
// in+out pairs alongside the settle contract call; the harness batches 16/tx for
// headroom (NIGHT change outputs + DUST balancing).
export const MAX_BUYERS_PER_BLOCK = 18;
export const BATCH_SIZE = 16;
