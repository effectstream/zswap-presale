// Focused runner for the Phase 4B chain-liveness path (node spent-nullifiers + known-roots
// + the operator's checkOfferLiveness). Boots its own test stack (whose sync node now runs
// the Midnight:Nullifier primitive + the known-roots poller + the liveness API) and runs
// ONLY livenessTest. Also a smoke that the new node config still boots.
//
//   bun run packages/tests/run-liveness.ts   (needs :5432 free + the dev stack DOWN)

import path from "node:path";
import { MidnightNames } from "@effectstream/orchestrator/launch-midnight";

import {
  anyError,
  printSummary,
  startInfrastructure,
  stopInfrastructure,
  waitForHealth,
  waitForOrchestrator,
  waitForProcess,
} from "./helpers.ts";

const LAUNCHER_PATH = path.resolve(import.meta.dirname!, "./start.test.ts");

if (!process.env["E2E_MAX_TIMEOUT"]) {
  process.env["E2E_MAX_TIMEOUT"] = "180000";
}

async function main(): Promise<void> {
  try {
    await startInfrastructure(LAUNCHER_PATH);
    await waitForOrchestrator();

    console.log("\n--- Phase 4B: chain liveness (spent-nullifiers + known-roots) ---\n");
    await waitForProcess(MidnightNames.PROOF_SERVER_WAIT, { waitForExit: true, timeoutMs: 300_000 });
    await waitForProcess(MidnightNames.CONTRACT_DEPLOY, { waitForExit: true, timeoutMs: 600_000 });
    await waitForProcess("sync");
    await waitForHealth();
    console.log("Midnight stack + sync node ready.\n");

    const { livenessTest } = await import("./stm/lifecycle.test.ts");
    await livenessTest();

    printSummary();
  } catch (e) {
    printSummary();
    console.error(e);
  } finally {
    await stopInfrastructure();
    if (anyError()) process.exit(1);
    process.exit(0);
  }
}

main();
