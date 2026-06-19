// Moved to @midnight-preorder/engine/core so the operator AND the sync-node DA ingestion
// share one root extractor. Thin re-export keeps existing operator + spike imports working.
export {
  extractOfferInputRoots,
  extractInputRoot,
  canonicalRootHex,
  RootExtractError,
} from "@midnight-preorder/engine/core";
