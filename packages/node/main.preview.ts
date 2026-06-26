// NOTE: Importing "@midnight-ntwrk/onchain-runtime-v3" first is a required
// workaround — it registers the onchain-runtime WASM bundle so ledger-state
// parsing works at runtime. Keep it ABOVE every other Midnight import.
import "@midnight-ntwrk/onchain-runtime-v3";

// Defensive: tolerate ZswapChainState.tryApply throwing on partial state during sync.
import { ZswapChainState } from "@midnight-ntwrk/ledger-v8";

const origTryApply = ZswapChainState.prototype.tryApply;
ZswapChainState.prototype.tryApply = function (...args) {
  try {
    return origTryApply.apply(this as any, args as any);
  } catch {
    return [this, new Map()];
  }
};

import { init, start } from "@effectstream/runtime";
import { main, suspend } from "effection";
import {
  toSyncProtocolWithNetwork,
  withEffectstreamStaticConfig,
} from "@effectstream/config";

import { config } from "./config.preview.ts";
import { migrationTable } from "@midnight-preorder/database";
import { apiRouter } from "./api.ts";
import { gameStateTransitions } from "./state-machine.ts";
import { grammar } from "./grammar.ts";

main(function* () {
  yield* init();
  console.log("Starting Midnight Preorder sync node (preview)");

  yield* withEffectstreamStaticConfig(config, function* () {
    yield* start({
      appName: "midnight-preorder",
      appVersion: "1.0.0",
      syncInfo: toSyncProtocolWithNetwork(config),
      gameStateTransitions,
      migrations: migrationTable,
      apiRouter,
      grammar,
    });
  });

  yield* suspend();
});
