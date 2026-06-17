// Focused runner for the posted-offer path (Phase 3 dual-mode batch + Phase 4 validation:
// wellFormed crypto + nullifier dedup). Boots its own test stack and runs ONLY
// postedOfferBatchTest — fast feedback for the validator changes (the 20 unrelated
// lifecycle asserts are isolated from this path; full regression: run-tests.ts).
//
//   bun run packages/tests/run-posted.ts   (needs :5432 free + the dev stack DOWN)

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

    console.log("\n--- Posted-offer path: dual-mode batch + wellFormed/nullifier validation ---\n");
    await waitForProcess(MidnightNames.PROOF_SERVER_WAIT, { waitForExit: true, timeoutMs: 300_000 });
    await waitForProcess(MidnightNames.CONTRACT_DEPLOY, { waitForExit: true, timeoutMs: 600_000 });
    console.log("Midnight stack ready.\n");

    const { postedOfferBatchTest } = await import("./stm/lifecycle.test.ts");
    await postedOfferBatchTest();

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
