/**
 * offer.ts — deserialize + validate a POSTed proven buyer offer (shared engine core).
 *
 * `validateProvenOffer` is the single source of truth for offer validation, used by BOTH
 * the operator (real-buyer.validatePostedOffer delegates here) and the sync node (the
 * DA-ingestion POST /api/offers). It does the cheap→expensive checks:
 *   - deserialize (a malformed / wrong-stage blob throws);
 *   - the offer's OWN segment-0 deltas are exactly { NIGHT: +night, TOKENX: -tokens } —
 *     it really spends `night` and takes `tokens` TOKENX of THIS contract's color;
 *   - CRYPTO: `verifyOfferWellFormed` verifies the ZK proofs (rejects forged coins).
 * It returns the offer's nullifiers (dedup) + input merkle roots (root-known liveness).
 * Chain liveness (nullifier-spent / root-known) is the CALLER's job — it needs chain state.
 */

import { Transaction } from "@midnight-ntwrk/ledger-v8";
import { SEGMENT, NIGHT_COLOR, tokenXColor } from "./constants.ts";
import { checkImbalances } from "./coins.ts";
import { verifyOfferWellFormed, collectNullifiers } from "./validator.ts";
import { extractOfferInputRoots } from "./extract-root.ts";

/** Deserialize a proven, "unbound" buyer offer from POSTed bytes (the markers the
 *  balancing adapter uses for an unbound, proven tx). */
export function deserializeProvenBuyerOffer(raw: Uint8Array): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (Transaction as any).deserialize("signature", "proof", "pre-binding", raw);
}

/**
 * Validate a POSTed proven buyer offer. Returns its nullifiers (for dedup) and input
 * merkle roots (for the chain root-known liveness check). Throws on any invalid offer.
 */
export function validateProvenOffer(
  provenTx: Uint8Array,
  tokens: bigint,
  night: bigint,
  contractAddress: string,
): { nullifiers: string[]; inputRoots: string[] } {
  if (tokens <= 0n) throw new Error("tokens must be > 0");
  const tx = deserializeProvenBuyerOffer(provenTx); // throws on a malformed / wrong-stage blob
  const TOKENX_COLOR = tokenXColor(contractAddress);
  const seg = checkImbalances(tx, SEGMENT, NIGHT_COLOR, TOKENX_COLOR);
  if (seg.a !== night) throw new Error(`offer NIGHT delta ${seg.a} != expected +${night} (price·tokens)`);
  if (seg.b !== -tokens) throw new Error(`offer TOKENX delta ${seg.b} != expected -${tokens}`);
  // Crypto: verify the ZK proofs (rejects forged offers that would inflate the 90% count).
  verifyOfferWellFormed(tx, new Date());
  return { nullifiers: collectNullifiers(tx), inputRoots: extractOfferInputRoots(tx) };
}
