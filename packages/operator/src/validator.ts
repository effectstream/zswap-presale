// Moved to @midnight-preorder/engine/core so the operator AND the sync-node DA ingestion
// share one validator. Thin re-export keeps existing operator + spike imports working.
export {
  verifyOfferWellFormed,
  collectNullifiers,
  buildStrictness,
  getBlankRefState,
} from "@midnight-preorder/engine/core";
