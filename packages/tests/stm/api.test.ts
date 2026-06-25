import type { Client } from "pg";
import { assert, API_PORT } from "../helpers.ts";

const BASE = `http://localhost:${API_PORT}`;

// Phase B: once the sync node has indexed the deployed PreorderSettlement
// contract, GET /api/campaign must return the deploy-time config (price/target)
// with an open status. We query the node's HTTP API (the real interface a
// frontend/operator uses) rather than the raw DB, since the engine writes user
// tables under its own schema. We poll because Midnight parallel sync runs with
// an ~18s delay.
export async function campaignIndexedTest(_db: Client): Promise<void> {
  await assert("campaign indexed from the on-chain contract (GET /api/campaign)", async () => {
    const deadline = Date.now() + 150_000;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${BASE}/api/campaign`);
        if (res.ok) {
          const row = (await res.json()) as any;
          if (row && row.contract_address) {
            console.log("[test] campaign:", row);
            // Deploy defaults: price=10/full, supply=100 full = 100·10^8 base units, status='open'.
            return (
              BigInt(row.price) === 10n &&
              BigInt(row.target_tokens) === 100n * 100_000_000n &&
              row.status === "open"
            );
          }
        }
      } catch {
        // node API not ready yet
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
    return false;
  });

  await assert("exchange history endpoint returns an array (GET /api/exchanges)", async () => {
    const res = await fetch(`${BASE}/api/exchanges`);
    if (!res.ok) return false;
    const arr = await res.json();
    return Array.isArray(arr);
  });
}
