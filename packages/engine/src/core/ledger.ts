// Read + decode a presale contract's on-chain ledger straight from the indexer — no
// wallet. Isomorphic: `indexerPublicDataProvider` runs in the browser and on Node.
// This is the one decode both the frontend (LedgerSummary) and the sync-node
// (CampaignFields) map from.

import { setNetworkId } from "@midnight-ntwrk/midnight-js-network-id";
import { indexerPublicDataProvider } from "@midnight-ntwrk/midnight-js-indexer-public-data-provider";
import * as PreorderContract from "@midnight-preorder/contract-preorder/contract";

export interface IndexerConfig {
  indexer: string;
  indexerWS: string;
  networkId: string;
}

/**
 * Query + decode the contract's ledger. Returns the raw decoded ledger record (the
 * fields exposed by `PreorderContract.ledger`), or null when the contract isn't
 * deployed / doesn't decode to a presale ledger — that null IS the validation.
 */
export async function queryLedger(
  cfg: IndexerConfig,
  contractAddress: string,
): Promise<Record<string, unknown> | null> {
  setNetworkId(cfg.networkId as never);
  const pub = indexerPublicDataProvider(cfg.indexer, cfg.indexerWS);
  const state = await pub.queryContractState(contractAddress);
  if (!state) return null;
  const l = PreorderContract.ledger(state.data) as Record<string, unknown>;
  if (l == null || l.price == null || l.targetTokens == null || l.tokensSold == null) return null;
  return l;
}
