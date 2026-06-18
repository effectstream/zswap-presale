/**
 * validator.ts — crypto validity for POSTed ZSwap offers (shared engine core).
 * Ported from the zswap-da reference (refstate.ts + derive.ts). Pure / no I/O, so it
 * runs both in the operator and in the sync node (the DA-ingestion validator).
 *
 * Two jobs, so an accumulated offer can be TRUSTED (each stored offer is provably valid):
 *   1. `verifyOfferWellFormed` — Transaction.wellFormed verifies the offer's ZK
 *      input/output proofs against bundled verifier keys, REJECTING forged / made-up
 *      coins. It is STATE-INDEPENDENT (a blank LedgerState suffices).
 *   2. `collectNullifiers` — derive the shielded nullifiers the offer consumes, so the
 *      caller can dedup (the same coin can't be POSTed twice and double-count toward 90%).
 *
 * Chain liveness (nullifier-spent on chain / merkle-root-known) is the sync node's job
 * (it indexes the chain's nullifier + recent-root sets). This module is pure / no I/O.
 *
 * NOTE: uses `import { Buffer } from "buffer"` (not "node:buffer") so the module stays
 * isomorphic — core/index.ts is pulled by the browser bundle, which polyfills "buffer".
 */

import { LedgerState, WellFormedStrictness } from "@midnight-ntwrk/ledger-v8";
import { Buffer } from "buffer";

// Our offers are built with `Transaction.fromParts("undeployed", …)` (see real-buyer.ts
// and engine/browser/exchange.ts), so the blank ref state's network id must match.
// (Mainnet is out of scope; if it lands, the offer construction + this id switch together.)
const NETWORK_ID = "undeployed";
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
 * double-spend, so callers dedup on these. The lowercase-hex-no-0x normalization MUST
 * match the sync node's `canonHex` (state-machine.ts) so a stored spent nullifier
 * compares equal to an offer's input nullifier (load-bearing for offer reaping).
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
