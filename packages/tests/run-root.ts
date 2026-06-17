// Standalone runner for the Phase 4B root-extraction spike (does extract-root.ts read a
// correct, real chain root from our offers?). Boots its own test stack; runs ONLY the
// root spike.
//
//   bun run packages/tests/run-root.ts   (needs :5432 free + the dev stack DOWN)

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

    console.log("\n--- Phase 4B spike: extract-root.ts on our offers (vs indexer roots) ---\n");
    await waitForProcess(MidnightNames.PROOF_SERVER_WAIT, { waitForExit: true, timeoutMs: 300_000 });
    await waitForProcess(MidnightNames.CONTRACT_DEPLOY, { waitForExit: true, timeoutMs: 600_000 });
    console.log("Midnight stack ready.\n");

    const { rootExtractionSpike } = await import("./spike/real-buyer.spike.ts");
    await rootExtractionSpike();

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
