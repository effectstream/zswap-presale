// Standalone runner for the Phase 3 spike (real-buyer proven-offer merge). Boots its
// own test stack (start.test.ts: pglite + Midnight node/indexer/proof + sync + balancer)
// and runs ONLY the spike — fast feedback while iterating, separate from the full suite.
//
//   bun run packages/tests/run-spike.ts   (needs :5432 free + the dev stack DOWN)

import path from "node:path";
import { MidnightNames } from "@effectstream/orchestrator/launch-midnight";

import {
  anyError,
  printSummary,
  startInfrastructure,
  stopInfrastructure,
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

    console.log("\n--- Phase 3 spike: real-buyer proven-offer merge ---\n");
    await waitForProcess(MidnightNames.PROOF_SERVER_WAIT, { waitForExit: true, timeoutMs: 180_000 });
    await waitForProcess(MidnightNames.CONTRACT_DEPLOY, { waitForExit: true, timeoutMs: 300_000 });
    console.log("Midnight stack ready.\n");

    const { realBuyerSpike } = await import("./spike/real-buyer.spike.ts");
    await realBuyerSpike();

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
