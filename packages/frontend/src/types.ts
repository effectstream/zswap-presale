// Types mirroring the ZSwap-presale test-harness HTTP API contract (base /api, JSON).
// The harness performs all Midnight/ZSwap/wallet operations server-side; the browser
// only consumes these shapes.

/** Sale status codes. 0=open (cancels allowed), 1=locked (sale complete at N·P NIGHT). */
export type CampaignStatus = 0 | 1; // 0=open, 1=locked

/** Whether the banked NIGHT is locked forever or owner-withdrawable. */
export type NightMode = 0 | 1; // 0=locked, 1=released

export interface Campaign {
  /** NIGHT charged per FULL token. */
  price: number;
  /** Token decimals; 1 full token = 10^decimals base units. UI amounts below are FULL tokens. */
  decimals: number;
  /** Total full tokens the contract issues (N). */
  targetTokens: number;
  /** The 90% self-serve threshold (in full tokens). */
  threshold90: number;
  /** Full tokens bought so far. */
  tokensSold: number;
  /** NIGHT banked in the vault so far. */
  nightReceived: number;
  /** 0=open (cancels allowed) · 1=locked (sale complete). */
  status: CampaignStatus;
  /** Count of executed exchange batches. */
  exchangeCount: number;
  /** Count of executed cancel batches. */
  cancelCount: number;
  /** 0=locked (NIGHT never leaves) · 1=released (owner withdraws after lock). */
  nightMode: NightMode;
  /** Human-readable NAME of the issued token (e.g. "Gate Token"). Optional — falls back to "TOKENX". */
  tokenName?: string;
  /** Short SYMBOL / ticker of the issued token (e.g. "GATE"). Optional — derived from the name if empty. */
  tokenSymbol?: string;
  /** NIGHT currently held by the vault. */
  vaultValue: number;
}

export type WalletRole = "master" | "buyer" | "funder";

export interface Wallet {
  id: string;
  label: string;
  role: WalletRole;
  shieldedAddress: string;
  night: number;
  /** TOKENX held by the wallet. */
  tokens: number;
  /** funders/master only: whether the wallet holds DUST (can submit / pay fees). */
  hasDust?: boolean;
}

/** A buyer's NIGHT→TOKENX exchange offer, or a holder's TOKENX→NIGHT cancel. */
export type OfferKind = "exchange" | "cancel";
export type OfferStatus = "pending" | "settled";

export interface Offer {
  id: string;
  walletId: string;
  tokens: number;
  night: number;
  kind: OfferKind;
  status: OfferStatus;
}

/** A recorded exchange batch (the intermediary executed pending NIGHT→TOKENX offers). */
export interface Exchange {
  id: string;
  /** number of buyers in the batch (the harness sends an id array; normalized to a count). */
  buyers: number;
  totalToken: number;
  totalNight: number;
  blockHash: string;
  at: number;
}

/** A recorded cancel batch (holders returned TOKENX for a NIGHT refund). */
export interface Cancel {
  id: string;
  buyers: number;
  totalToken: number;
  totalNight: number;
  blockHash: string;
  at: number;
}

/** A recorded owner withdrawal (vault drained in released mode after the sale locks). */
export interface Withdrawal {
  id: string;
  totalNight: number;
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
  exchanges: Exchange[];
  cancels: Cancel[];
  withdrawals: Withdrawal[];
}

// ── Request / response shapes for the action endpoints ──────────────────────

export interface DeployBody {
  price?: number;
  target?: number;
  /** true → released (owner can withdraw); false/undefined → locked. */
  nightReleased?: boolean;
  /** Optional NAME for the issued token; ignored if not yet supported. */
  tokenName?: string;
  /** Optional SYMBOL / ticker for the issued token; derived from the name if omitted. */
  tokenSymbol?: string;
}
export interface DeployResult {
  contractAddress: string;
}

export interface WalletsBatchBody {
  count: number;
  /** Field NAMES are the API contract; they carry the buyer's intended TOKENX range. */
  minTickets: number;
  maxTickets: number;
}
export interface WalletsBatchResult {
  wallets: Array<{ id: string; label: string; tokens: number; night: number }>;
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

/** POST /api/exchange — the intermediary executes pending NIGHT→TOKENX offers in batches. */
export interface ExchangeBody {
  walletIds?: string[];
}
export interface ExchangeBatch {
  buyers: number;
  totalToken: number;
  totalNight: number;
  blockHash: string;
}
export interface ExchangeResult {
  batches: ExchangeBatch[];
}

/** POST /api/cancel — holders return TOKENX → NIGHT refund in batches. */
export interface CancelBody {
  walletIds?: string[];
}
export interface CancelBatch {
  buyers: number;
  totalToken: number;
  totalNight: number;
  blockHash: string;
}
export interface CancelResult {
  batches: CancelBatch[];
}

/** POST /api/withdraw — owner drains the vault (released mode, sale locked). */
export interface WithdrawResult {
  result: {
    totalNight: number;
    blockHash: string;
  };
}

/** A single SSE progress event from GET /api/events. */
export interface ProgressEvent {
  type: string;
  msg?: string;
  [key: string]: unknown;
}

// ── Block-sizing constants (see docs/SIZING.md) ─────────────────────────────
// An exchange tx must fit in one block: the measured hard ceiling is 18 buyer
// in+out pairs alongside the exchange contract call; the harness batches 16/tx for
// headroom (NIGHT change outputs + DUST balancing).
export const MAX_BUYERS_PER_BLOCK = 18;
export const BATCH_SIZE = 16;
