import path from "node:path";
import type { OrchestratorConfig } from "@effectstream/orchestrator/config";
import { DbNames, launchPglite } from "@effectstream/orchestrator/launch-pglite";
import {
  launchMidnight,
  MidnightNames,
} from "@effectstream/orchestrator/launch-midnight";

const root = path.resolve(import.meta.dirname!, "../..");

const midnightDeps = [MidnightNames.CONTRACT_DEPLOY];

export default {
  processes: [
    ...launchPglite(),

    {
      name: "compact-build",
      description: "Compile the PreorderSettlement Compact contract",
      cwd: path.join(root, "packages/contracts-midnight/contract-preorder"),
      args: ["run", "compact"],
      waitToExit: true,
    },

    ...launchMidnight(
      "@midnight-preorder/contracts-midnight",
      { cwd: path.join(root, "packages/contracts-midnight") },
      {
        env: { MIDNIGHT_STORAGE_PASSWORD: "YourPasswordMy1!" },
        dependsOn: ["compact-build"],
      },
    ),

    {
      name: "sync",
      description: "Preorder sync node (test)",
      args: ["run", "packages/node/main.dev.ts"],
      waitToExit: false,
      type: "system-dependency",
      env: { PGLITE: "true", ENABLE_DEV_AND_DEBUG_ENDPOINTS: "true" },
      dependsOn: [DbNames.PGLITE_WAIT, ...midnightDeps],
    },

    {
      // The lifecycle tests drive the operator/engine IN-PROCESS, but the proven
      // exchange tx is submitted via the balancing-adapter batcher (DUST + submit), so
      // that service IS needed in the test stack.
      name: "balancer",
      description: "Balancing-adapter batcher (test) — pays DUST + submits proven txs (port 3334)",
      args: ["run", "packages/batcher/batcher.dev.ts"],
      waitToExit: false,
      type: "system-dependency",
      env: { MIDNIGHT_STORAGE_PASSWORD: "YourPasswordMy1!" },
      stopProcessAtPort: [3334],
      dependsOn: [...midnightDeps],
    },
  ],
} satisfies OrchestratorConfig;
