import { main, suspend } from "effection";
import {
  createNewBatcher,
  FileStorage,
  type BatcherConfig as SdkBatcherConfig,
  type DefaultBatcherInput,
} from "@effectstream/batcher-sdk";

import { loadBatcherConfig } from "./config.ts";
import { createMidnightBalancingAdapter } from "./midnight-balancing.ts";

// The owner/operator service. It exposes an HTTP endpoint (port 3334) and a
// `midnight-balancer` target backed by MidnightBalancingAdapter: hand it an
// UNBALANCED, already-merged settlement transaction (the `settle` contract call
// merged with the buyers' ZSwap offers — built by ./settlement.ts) and it adds
// DUST fees from the MASTER wallet and submits it. The owner contributes no NIGHT.
//
// maxBatchSize:1 — a Midnight settlement tx carries ZK proofs and is submitted
// on its own (the "batch" here is the set of buyer offers already merged INTO
// the one settlement tx upstream, not multiple txs grouped by the SDK).

const BALANCER_TARGET = "midnight-balancer";

const batcherConfig = loadBatcherConfig();
const midnightAdapter = createMidnightBalancingAdapter(batcherConfig);

const sdkConfig: SdkBatcherConfig<DefaultBatcherInput> = {
  pollingIntervalMs: batcherConfig.pollingIntervalMs,
  enableHttpServer: true,
  namespace: "",
  confirmationLevel: "wait-receipt",
  enableEventSystem: false,
  port: batcherConfig.port,
};

const storage = new FileStorage(batcherConfig.storageDir);
const batcher = createNewBatcher(sdkConfig, storage);

batcher.addBlockchainAdapter(BALANCER_TARGET, midnightAdapter, {
  criteriaType: "size",
  maxBatchSize: 1,
});

main(function* () {
  console.log(
    `[preorder-operator] starting on :${batcherConfig.port} (target=${BALANCER_TARGET})`,
  );
  try {
    yield* batcher.runBatcher();
  } catch (error) {
    console.error("[preorder-operator] error:", error);
    yield* batcher.gracefulShutdownOp();
  }
  yield* suspend();
});
