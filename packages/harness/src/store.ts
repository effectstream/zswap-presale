/**
 * store.ts — in-memory registry for the harness. Holds wallet handles, offers,
 * settlements, redemptions, and a cached campaign snapshot.
 *
 * No persistence — this is a dev/test harness; everything lives for the process.
 */

import type { ManagedWallet } from "./midnight.ts";

export type WalletRole = "master" | "buyer" | "funder";
export type OfferKind = "settle" | "redeem";
export type OfferStatus = "pending" | "settled" | "redeemed";

export interface WalletRecord {
  id: string;
  label: string;
  role: WalletRole;
  seed: string;
  shieldedAddress: string;
  /** target tickets this buyer wants (random in [min,max] for batch-created) */
  tickets: bigint;
  /** NIGHT this buyer was funded with (price·tickets) */
  fundedNight: bigint;
  /**
   * For role "funder"/"master": whether this wallet holds DUST and can therefore
   * SUBMIT (pay fees for) its own funding txs. The genesis master is dust-funded;
   * secondary funders are made dust-capable at startup by registering their
   * unshielded NIGHT for dust generation (see wallet-manager.initFunderPool /
   * bootstrapFunderDust). Dust-capable funders join the parallel submission set;
   * any that fail to bootstrap stay visible but are skipped (master covers them).
   */
  hasDust?: boolean;
  /** live wallet handle */
  handle: ManagedWallet;
}

export interface OfferRecord {
  id: string;
  walletId: string;
  tickets: bigint;
  night: bigint; // for settle: price·tickets ; for redeem: 0 (tickets→tokens 1:1)
  kind: OfferKind;
  status: OfferStatus;
  /** the proven/assembled buyer legs, kept until folded into a batch */
  // deno-lint-ignore no-explicit-any
  legs?: any;
}

export interface SettlementRecord {
  id: string;
  buyers: string[]; // wallet ids
  totalToken: bigint;
  totalNight: bigint;
  blockHash: string;
  at: string; // ISO
}

export interface RedemptionRecord {
  id: string;
  buyers: string[];
  totalTicket: bigint;
  blockHash: string;
  at: string;
}

export interface CampaignCache {
  price: bigint;
  targetTickets: bigint;
  ticketsMinted: bigint;
  nightReceived: bigint;
  settlements: bigint;
  ticketsRedeemed: bigint;
  status: number;
  vaultValue: bigint;
  ticketName: string;
  tokenName: string;
}

class Store {
  contractAddress = "";
  wallets = new Map<string, WalletRecord>();
  offers = new Map<string, OfferRecord>();
  settlements: SettlementRecord[] = [];
  redemptions: RedemptionRecord[] = [];
  campaign: CampaignCache | null = null;

  // monotonically increasing id counters
  #wid = 0;
  #fid = 0;
  #oid = 0;
  #sid = 0;
  #rid = 0;

  /** the genesis-funded master wallet, built once and reused */
  master: WalletRecord | null = null;
  /** true once the funder pool has been seeded at startup */
  funderPoolReady = false;

  nextWalletId(): string {
    return `w${++this.#wid}`;
  }
  nextFunderId(): string {
    return `f${++this.#fid}`;
  }
  nextOfferId(): string {
    return `o${++this.#oid}`;
  }
  nextSettlementId(): string {
    return `s${++this.#sid}`;
  }
  nextRedemptionId(): string {
    return `r${++this.#rid}`;
  }

  buyers(): WalletRecord[] {
    return [...this.wallets.values()].filter((w) => w.role === "buyer");
  }

  funders(): WalletRecord[] {
    return [...this.wallets.values()].filter((w) => w.role === "funder");
  }

  walletById(id: string): WalletRecord | undefined {
    return this.wallets.get(id);
  }

  pendingOffers(kind: OfferKind): OfferRecord[] {
    return [...this.offers.values()].filter((o) => o.kind === kind && o.status === "pending");
  }

  /** drop everything except the (still-running) master + funder pool — used on redeploy */
  resetForRedeploy(): void {
    this.offers.clear();
    this.settlements = [];
    this.redemptions = [];
    this.campaign = null;
    // stop + drop buyer wallets; keep master AND the funder pool (both long-lived).
    this.wallets = new Map(
      [...this.wallets.entries()].filter(([, w]) => w.role === "master" || w.role === "funder"),
    );
    this.#wid = this.master ? 1 : 0;
    // NB: #fid is left untouched so funder ids stay stable across redeploys.
    this.#oid = 0;
    this.#sid = 0;
    this.#rid = 0;
  }
}

export const store = new Store();
