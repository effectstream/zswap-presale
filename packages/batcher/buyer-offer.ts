// ─────────────────────────────────────────────────────────────────────────────
// Buyer offer builder  (build brief §5; ledger proof: atomic-settlement-TEST-PLAN.md)
// ─────────────────────────────────────────────────────────────────────────────
//
// A buyer starts with ONLY NIGHT and wants `wantTickets` tickets. They build an
// offer that is UNBALANCED on its own:
//
//   inputs:  their NIGHT coin(s)      → delta { NIGHT: +price*wantTickets }
//   outputs: a self-addressed TICKET  → delta { TICKET: -wantTickets }   (color
//            tokenType(domainSep, contractAddress) — a color they have NEVER held)
//
// The TICKET output is allowed even though the buyer never held that color: at the
// ledger level an output is just a commitment + well-formedness proof, not a proof
// of ownership (build brief §5.1, confirmed). The offer cannot settle in isolation
// (its TICKET delta is negative); it only nets once the contract's `settle` mints
// the aggregate TICKET supply and banks the NIGHT — see ./settlement.ts.
//
// ⚠️ LIVE-VALIDATION (build brief §5.2, §10 prototype item #2): the OUTPUT side is
// confirmed buildable in an unheld color; the INPUT side (spending the buyer's
// NIGHT) needs the buyer's ZSwap secret keys + the coin's Merkle index + chain
// state, produced by the buyer's wallet or the low-level ledger-v8/zswap bindings.
// This module encodes the construction; run it against `bun run dev` to validate.

import {
  // ledger-v8 (WASM) re-exports the zswap coin/offer builders.
  createShieldedCoinInfo,
  ZswapOffer,
  ZswapOutput,
  type ZswapChainState,
} from "@midnight-ntwrk/ledger-v8";

export interface BuyerKeys {
  /** Buyer's ZSwap coin public key (hex / CoinPublicKey). */
  coinPublicKey: unknown;
  /** Buyer's ZSwap encryption public key (so the buyer can decrypt the ticket). */
  encPublicKey: unknown;
}

export interface BuyerOfferParams {
  /** Ticket token color = tokenType(domainSep, contractAddress), 64-hex. */
  ticketColor: string;
  /** How many tickets this buyer wants. */
  wantTickets: bigint;
  /** Fixed price (NIGHT per ticket) — must match the contract's `price`. */
  price: bigint;
  buyer: BuyerKeys;
}

/**
 * Build the OUTPUT side of a buyer offer: a self-addressed TICKET coin of the
 * (not-yet-held) ticket color. This half is confirmed buildable (§5.1).
 *
 * Returns a ZswapOffer carrying delta { TICKET: -wantTickets }. The NIGHT input
 * side must be merged in by the buyer's wallet (see `attachNightInput`).
 */
export function buildTicketOutputOffer(params: BuyerOfferParams): ZswapOffer {
  const wantCoin = createShieldedCoinInfo(params.ticketColor, params.wantTickets);
  // segment 0 (guaranteed) — settlement is all-or-nothing in one segment (H1/H3).
  const ticketOut = ZswapOutput.new(
    wantCoin,
    0,
    params.buyer.coinPublicKey as any,
    params.buyer.encPublicKey as any,
  );
  return ZswapOffer.fromOutput(ticketOut as any);
}

/**
 * Attach the buyer's NIGHT input (delta { NIGHT: +price*wantTickets }) to the
 * ticket-output offer and return the merged, unbalanced buyer offer.
 *
 * The NIGHT input is produced from the buyer's shielded wallet (preferred) or the
 * low-level ZswapInput path using the buyer's secret keys + the coin's Merkle
 * index against `chainState`. The wallet route mirrors token_vault_shielded.rs's
 * withdraw path (build brief §5.2).
 */
export function attachNightInput(
  ticketOffer: ZswapOffer,
  nightInputOffer: ZswapOffer,
): ZswapOffer {
  // Offer::merge sums the per-token deltas and unions disjoint coins.
  return ticketOffer.merge(nightInputOffer as any) as ZswapOffer;
}

/**
 * Per-buyer expected deltas — used by the operator's pre-flight imbalance check
 * and by tests, independent of the live wallet path above.
 */
export function expectedBuyerDeltas(params: BuyerOfferParams): {
  nightIn: bigint;
  ticketOut: bigint;
} {
  return {
    nightIn: params.price * params.wantTickets,
    ticketOut: params.wantTickets,
  };
}

export type { ZswapChainState };
