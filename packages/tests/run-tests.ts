import path from "node:path";
import type { Client } from "pg";
import { MidnightNames } from "@effectstream/orchestrator/launch-midnight";

import {
  anyError,
  getDBConnection,
  printSummary,
  startInfrastructure,
  stopInfrastructure,
  waitForHealth,
  waitForOrchestrator,
  waitForProcess,
} from "./helpers.ts";

const LAUNCHER_PATH = path.resolve(import.meta.dirname!, "./start.test.ts");

// Midnight parallel sync has an 18s delay — give assertions a generous timeout.
if (!process.env["E2E_MAX_TIMEOUT"]) {
  process.env["E2E_MAX_TIMEOUT"] = "180000";
}

async function main(): Promise<void> {
  let db: Client | null = null;
  try {
    await startInfrastructure(LAUNCHER_PATH);
    await waitForOrchestrator();

    // ── Phase A: Infrastructure ────────────────────────────────────────────
    console.log("\n--- Phase A: Infrastructure ---\n");
    await waitForProcess(MidnightNames.PROOF_SERVER_WAIT, {
      waitForExit: true,
      timeoutMs: 180_000,
    });
    console.log("Midnight infrastructure ready.");

    const { midnightReadyTest } = await import("./infra/midnight-ready.test.ts");
    await midnightReadyTest();

    await waitForProcess(MidnightNames.CONTRACT_DEPLOY, {
      waitForExit: true,
      timeoutMs: 300_000,
    });
    console.log("PreorderSettlement contract deployed.");

    await waitForProcess("sync");
    await waitForHealth();
    console.log("Sync node is healthy.\n");

    // ── Phase B: State Machine / DB / API ───────────────────────────────────
    console.log("\n--- Phase B: STM / DB / API ---\n");
    db = getDBConnection();

    const { campaignIndexedTest } = await import("./stm/api.test.ts");
    await campaignIndexedTest(db);

    // ── Phase C: Operator lifecycle (multiple users, a series of batches) ────
    // Drives the operator engine IN-PROCESS against this stack's Midnight (deploy +
    // fund N buyers + execute a multi-batch series crossing 90% → lock at 100%).
    console.log("\n--- Phase C: Operator lifecycle (multi-user, multi-batch) ---\n");
    const { multiBatchLifecycleTest } = await import("./stm/lifecycle.test.ts");
    await multiBatchLifecycleTest();

    printSummary();
  } catch (e) {
    printSummary();
    console.error(e);
  } finally {
    if (db) await db.end();
    await stopInfrastructure();
    if (anyError()) process.exit(1);
    process.exit(0);
  }
}

main();
