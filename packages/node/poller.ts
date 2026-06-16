// Runtime poller for user-registered contracts (the `tracked_contracts` table).
// The framework can't add STM primitives at runtime, so instead of indexing these
// per-block we re-read each one's ledger from the indexer on an interval and upsert
// its campaign row — dynamic, no restart, no new primitive. The boot contract keeps
// tracking via the STM primitive (history intact); this only covers POSTed contracts.
// (Future: replace with a Midnight:Registry primitive — see the plan's TODO.)

import { getTrackedContracts, upsertCampaign, insertExchangeSnapshot } from "@midnight-preorder/database";
import { readCampaignFor, campaignUpsertParams } from "./contract-reader.ts";
import { emitAppEvent } from "./event-bus.ts";

const INTERVAL_MS = 5_000;
const lastExchangeCount = new Map<string, bigint>();

/** Start the interval loop. dbConn is the ready connection handed to the apiRouter. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function startTrackedContractsPoller(dbConn: any): void {
  let inFlight = false;

  const tick = async (): Promise<void> => {
    if (inFlight) return;
    inFlight = true;
    try {
      const tracked = await getTrackedContracts.run(undefined, dbConn);
      for (const row of tracked) {
        const address = row.contract_address;
        const c = await readCampaignFor(address);
        if (!c) continue; // contract gone / undecodable — skip this tick
        await upsertCampaign.run(campaignUpsertParams(address, c), dbConn);

        // Append exchange history when the on-chain exchange counter advances.
        const prev = lastExchangeCount.get(address) ?? -1n;
        if (c.exchangeCount > 0n && c.exchangeCount !== prev) {
          await insertExchangeSnapshot.run(
            {
              contract_address: address,
              block_height: 0,
              exchange_count: Number(c.exchangeCount),
              tokens_sold: c.tokensSold.toString(),
              night_received: c.nightReceived.toString(),
              status: c.status,
            },
            dbConn,
          );
          lastExchangeCount.set(address, c.exchangeCount);
          emitAppEvent({
            type: "exchange",
            contractAddress: address,
            exchangeCount: Number(c.exchangeCount),
            tokensSold: c.tokensSold.toString(),
            nightReceived: c.nightReceived.toString(),
            status: c.status,
          });
          if (c.status === "locked") emitAppEvent({ type: "sale_locked", contractAddress: address });
        }
      }
    } catch (e) {
      console.warn("[tracked-poller] tick failed:", e instanceof Error ? e.message : e);
    } finally {
      inFlight = false;
    }
  };

  // Delay the first tick so it doesn't race ahead of the user-migration that
  // creates `tracked_contracts` during startup.
  setTimeout(() => void tick(), INTERVAL_MS);
  setInterval(() => void tick(), INTERVAL_MS);
  console.log(`[tracked-poller] started (every ${INTERVAL_MS}ms)`);
}
