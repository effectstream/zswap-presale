/**
 * state.ts — assemble the GET /api/state response.
 *
 * The campaign block is read fresh from chain (cached into the store) and is the
 * authoritative numbers the frontend renders. Per-wallet balances are read from
 * each wallet's live state. Offers/settlements/redemptions come straight from the
 * store.
 */

import { store } from "./store.ts";
import { ticketColor, tokenColor, readOnChainCampaign, NIGHT_COLOR, readShieldedBalance } from "./midnight.ts";
import { getMasterProviders } from "./wallet-manager.ts";

const STATUS_NAME = ["open", "complete", "failed"] as const;

export interface StateResponse {
  contractAddress: string;
  campaign: {
    price: string;
    targetTickets: string;
    ticketsMinted: string;
    nightReceived: string;
    settlements: string;
    ticketsRedeemed: string;
    status: string; // "open" | "complete" | "failed"
    vaultValue: string;
    ticketName: string;
    tokenName: string;
  } | null;
  wallets: Array<{
    id: string;
    label: string;
    role: string;
    shieldedAddress: string;
    night: string;
    tickets: string;
    tokens: string;
    /** funders/master only: whether the wallet holds DUST (can submit/pay fees) */
    hasDust?: boolean;
  }>;
  offers: Array<{ id: string; walletId: string; tickets: string; night: string; kind: string; status: string }>;
  settlements: Array<{ id: string; buyers: string[]; totalToken: string; totalNight: string; blockHash: string; at: string }>;
  redemptions: Array<{ id: string; buyers: string[]; totalTicket: string; blockHash: string; at: string }>;
}

/**
 * Build the full state snapshot. `refreshChain` re-reads the on-chain campaign
 * (default true); pass false to serve the last cached campaign for a fast path.
 */
export async function buildState(refreshChain = true): Promise<StateResponse> {
  const contractAddress = store.contractAddress;
  const TICKET_COLOR = contractAddress ? ticketColor(contractAddress) : null;
  const TOKEN_COLOR = contractAddress ? tokenColor(contractAddress) : null;

  // Campaign: read fresh (cheap indexer query) unless told not to.
  if (refreshChain && contractAddress) {
    try {
      const providers = await getMasterProviders();
      const c = await readOnChainCampaign(providers, contractAddress);
      if (c) store.campaign = c;
    } catch {
      /* fall back to cached campaign */
    }
  }

  const campaign = store.campaign
    ? {
        price: store.campaign.price.toString(),
        targetTickets: store.campaign.targetTickets.toString(),
        ticketsMinted: store.campaign.ticketsMinted.toString(),
        nightReceived: store.campaign.nightReceived.toString(),
        settlements: store.campaign.settlements.toString(),
        ticketsRedeemed: store.campaign.ticketsRedeemed.toString(),
        status: STATUS_NAME[store.campaign.status] ?? String(store.campaign.status),
        vaultValue: store.campaign.vaultValue.toString(),
        ticketName: store.campaign.ticketName ?? "",
        tokenName: store.campaign.tokenName ?? "",
      }
    : null;

  // Per-wallet balances. Read in parallel; tolerate transient read errors.
  const wallets = await Promise.all(
    [...store.wallets.values()].map(async (rec) => {
      let night = 0n;
      let tickets = 0n;
      let tokens = 0n;
      try {
        const w = rec.handle.result.wallet;
        night = await readShieldedBalance(w, NIGHT_COLOR);
        if (TICKET_COLOR) tickets = await readShieldedBalance(w, TICKET_COLOR);
        if (TOKEN_COLOR) tokens = await readShieldedBalance(w, TOKEN_COLOR);
      } catch {
        /* leave zeros on transient read error */
      }
      return {
        id: rec.id,
        label: rec.label,
        role: rec.role,
        shieldedAddress: rec.shieldedAddress,
        night: night.toString(),
        tickets: tickets.toString(),
        tokens: tokens.toString(),
        ...(rec.role === "funder" || rec.role === "master" ? { hasDust: rec.hasDust ?? false } : {}),
      };
    }),
  );

  const offers = [...store.offers.values()].map((o) => ({
    id: o.id,
    walletId: o.walletId,
    tickets: o.tickets.toString(),
    night: o.night.toString(),
    kind: o.kind,
    status: o.status,
  }));

  const settlements = store.settlements.map((s) => ({
    id: s.id,
    buyers: s.buyers,
    totalToken: s.totalToken.toString(),
    totalNight: s.totalNight.toString(),
    blockHash: s.blockHash,
    at: s.at,
  }));

  const redemptions = store.redemptions.map((r) => ({
    id: r.id,
    buyers: r.buyers,
    totalTicket: r.totalTicket.toString(),
    blockHash: r.blockHash,
    at: r.at,
  }));

  return { contractAddress, campaign, wallets, offers, settlements, redemptions };
}
