import path from "node:path";
import { fileURLToPath } from "node:url";

import { midnightNetworkConfig } from "@effectstream/midnight-contracts/midnight-env";
import { ENV } from "@effectstream/utils/node-env";

// The operator/owner service config. The `walletSeed` funds the MASTER / DUST
// wallet that balances the settlement transaction on the owner's behalf — the
// owner itself holds NO NIGHT (see the build brief §6 and the ledger proof). The
// DUST it adds only pays fees; it never supplies NIGHT or TOKEN.
export interface BatcherConfig {
  port: number;
  pollingIntervalMs: number;
  storageDir: string;
  walletSeed: string | string[];
  midnight: {
    id: string;
    indexer: string;
    indexerWS: string;
    node: string;
    proofServer: string;
  };
}

const DEFAULT_STORAGE_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "operator-data",
);

// Dedicated seed for the operator's master/DUST wallet. Distinct from any wallet
// the rest of the stack uses — two wallets on the same seed against one node will
// fight over the connection.
const OPERATOR_SEED = [
  "0000000000000000000000000000000000000000000000000000000000000003",
  "0000000000000000000000000000000000000000000000000000000000000004",
];

export function loadBatcherConfig(): BatcherConfig {
  return {
    port: ENV.getNumber("OPERATOR_PORT", 3334),
    pollingIntervalMs: ENV.getNumber("OPERATOR_POLLING_INTERVAL_MS", 250),
    storageDir: ENV.getString("OPERATOR_STORAGE_DIR", DEFAULT_STORAGE_DIR),
    walletSeed: ENV.getString("OPERATOR_WALLET_SEED") || OPERATOR_SEED,
    midnight: {
      id: midnightNetworkConfig.id,
      indexer: midnightNetworkConfig.indexer,
      indexerWS: midnightNetworkConfig.indexerWS,
      node: midnightNetworkConfig.node,
      proofServer: midnightNetworkConfig.proofServer,
    },
  };
}
