// Isomorphic engine core — the contract-interaction primitives shared by the browser
// buyer flow (@midnight-preorder/engine/browser) and the Node operator service
// (@midnight-preorder/engine/node). No environment-specific providers live here.

export { SEGMENT, PRESALE_PRIVATE_STATE_ID, NIGHT_COLOR, tokenXColor } from "./constants.ts";
export { firstValue, findExactCoin, findCoinAtLeast, checkImbalances } from "./coins.ts";
export { compilePresaleContract, witnesses, createWitnesses } from "./contract.ts";
export { queryLedger, type IndexerConfig } from "./ledger.ts";
// Shared POSTed-offer validation (used by the operator + the sync-node DA ingestion).
export { verifyOfferWellFormed, collectNullifiers, buildStrictness, getBlankRefState } from "./validator.ts";
export { extractOfferInputRoots, extractInputRoot, canonicalRootHex, RootExtractError } from "./extract-root.ts";
export { deserializeProvenBuyerOffer, validateProvenOffer } from "./offer.ts";
