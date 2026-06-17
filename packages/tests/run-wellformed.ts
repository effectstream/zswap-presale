// Standalone runner for the Phase 4 wellFormed spike (does Transaction.wellFormed pass
// on our proven-unbound offers?). Boots its own test stack; runs ONLY the wellFormed
// spike for fast feedback.
//
//   bun run packages/tests/run-wellformed.ts   (needs :5432 free + the dev stack DOWN)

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

    console.log("\n--- Phase 4 spike: Transaction.wellFormed on our proven offers ---\n");
    // Generous boot timeouts — under heavy machine load the proof server (boot-contract
    // constructor proof) can take well past the defaults.
    await waitForProcess(MidnightNames.PROOF_SERVER_WAIT, { waitForExit: true, timeoutMs: 300_000 });
    await waitForProcess(MidnightNames.CONTRACT_DEPLOY, { waitForExit: true, timeoutMs: 600_000 });
    console.log("Midnight stack ready.\n");

    const { wellFormedSpike } = await import("./spike/real-buyer.spike.ts");
    await wellFormedSpike();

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
