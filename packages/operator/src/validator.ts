/**
 * validator.ts — Phase 4 crypto validity for POSTed ZSwap offers, ported from the
 * zswap-da reference (~/effectstream-b/templates/zswap-da/packages/validator:
 * refstate.ts + derive.ts).
 *
 * Two jobs, so the 90% accumulation can be TRUSTED (each stored offer is provably valid):
 *   1. `verifyOfferWellFormed` — Transaction.wellFormed verifies the offer's ZK
 *      input/output proofs against bundled verifier keys, REJECTING forged / made-up
 *      coins. It is STATE-INDEPENDENT (a blank LedgerState suffices) — confirmed on our
 *      proven-"pre-binding" offers by the wellFormed spike.
 *   2. `collectNullifiers` — derive the shielded nullifiers the offer consumes, so the
 *      caller can dedup (the same coin can't be POSTed twice and double-count toward 90%).
 *
 * Chain liveness (nullifier-spent on chain / merkle-root-known) is Phase B — it needs the
 * node to index the chain's nullifier + recent-root sets (the reference's node does this
 * via a Midnight nullifier sync primitive). This module is pure / no I/O.
 */

import { LedgerState, WellFormedStrictness } from "@midnight-ntwrk/ledger-v8";
import { Buffer } from "node:buffer";

// Offers are built with `Transaction.fromParts(<networkId>, …)` (see real-buyer.ts and
// engine/browser/exchange.ts) using the ACTUAL network — so the blank ref state's network id
// must match it, else wellFormed throws "invalid network ID - expect '…' found '…'". Derive it
// from the env (same source as midnight.ts setNetworkId): "preview" on Preview, "undeployed" in dev.
const NETWORK_ID = process.env.MIDNIGHT_NETWORK_ID || "undeployed";
let blankCache: LedgerState | null = null;

export function getBlankRefState(): LedgerState {
  if (!blankCache) blankCache = LedgerState.blank(NETWORK_ID);
  return blankCache;
}

/**
 * Strictness for an OPEN (intentionally unbalanced) ZSwap offer — mirrors the reference's
 * refstate.buildStrictness. Every flag explicit:
 *   enforceBalancing=false  ← open offers are unbalanced by design (true rejects all).
 *   verifyNativeProofs=true ← verify the zswap input/output ZK proofs (rejects forgeries).
 *   enforceLimits=false     ← we cap size ourselves (the limit check reads a blank param).
 */
export function buildStrictness(): WellFormedStrictness {
  const s = new WellFormedStrictness();
  s.enforceBalancing = false;
  s.verifyNativeProofs = true;
  s.verifyContractProofs = true;
  s.verifySignatures = true;
  s.enforceLimits = false;
  return s;
}

function toHex(value: unknown): string {
  if (value instanceof Uint8Array) return Buffer.from(value).toString("hex").toLowerCase();
  if (typeof value === "string") return (value.startsWith("0x") || value.startsWith("0X") ? value.slice(2) : value).toLowerCase();
  return String(value).toLowerCase();
}

/**
 * Every shielded nullifier the offer consumes — across the guaranteed + fallible
 * segments, both `inputs` and `transients` (ported from derive.collectNullifiers). A
 * nullifier is the unique spend-marker for a coin; two offers sharing one would
 * double-spend, so callers dedup on these.
 */
export function collectNullifiers(tx: any): string[] {
  const out: string[] = [];
  const offers: any[] = [];
  if (tx.guaranteedOffer) offers.push(tx.guaranteedOffer);
  const fallible = tx.fallibleOffer;
  if (fallible && typeof fallible.values === "function") {
    for (const o of fallible.values()) if (o) offers.push(o);
  }
  for (const o of offers) {
    for (const i of o.inputs ?? []) out.push(toHex(i.nullifier));
    for (const t of o.transients ?? []) out.push(toHex(t.nullifier));
  }
  return out;
}

/**
 * Verify the offer's ZK proofs + signatures (the security-critical, state-independent
 * crypto check). Throws on a forged / malformed / made-up offer; returns on success.
 */
export function verifyOfferWellFormed(tx: any, tblock: Date): void {
  tx.wellFormed(getBlankRefState(), buildStrictness(), tblock);
}
