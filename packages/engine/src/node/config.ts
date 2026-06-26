// Node engine config — network endpoints + paths the operator service and tests use.
// Resolves the same `undeployed` Midnight stack the harness used.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { midnightNetworkConfig } from "@effectstream/midnight-contracts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// packages/engine/src/node → packages/contracts-midnight/...
export const CONTRACTS_MIDNIGHT = path.resolve(HERE, "../../../contracts-midnight");
export const MANAGED_DIR = path.join(CONTRACTS_MIDNIGHT, "contract-preorder/src/managed");

export const PRIVATE_STATE_ID = "preorderPrivateState";
export const PRIVATE_STATE_STORE = "preorder-private-state";

/** Master/operator seed (genesis-funded on the undeployed local net): 0x00..01. */
export const MASTER_SEED = midnightNetworkConfig.walletSeed;

/** URL of the balancing-adapter batcher (pays DUST + submits). */
export const BALANCER_URL = process.env.BALANCER_URL ?? "http://localhost:3334";

export const networkUrls = {
  id: midnightNetworkConfig.id,
  indexer: midnightNetworkConfig.indexer,
  indexerWS: midnightNetworkConfig.indexerWS,
  node: midnightNetworkConfig.node,
  proofServer: midnightNetworkConfig.proofServer,
} as const;
