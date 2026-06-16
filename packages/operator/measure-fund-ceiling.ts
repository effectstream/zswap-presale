// ─────────────────────────────────────────────────────────────────────────────
// Empirically measure the max safe outputs-per-tx for a MULTI-OUTPUT funding
// transfer (the real fundShieldedMulti path: 1 funder input + K shielded NIGHT
// outputs + change + DUST overhead), against the LIVE proof server + cost model.
//
//   bun run packages/harness/measure-fund-ceiling.ts [maxK]
//
// HOW: build a real wallet.transferTransaction with K NIGHT outputs from the
// genesis master, finalizeTransaction() (proves on the live proof server, the
// same proving a real submit does), then read finalized.cost(params) and run
// params.normalizeFullness(cost) — which throws at the exact point the node
// returns BlockLimitExceeded. We do NOT submit; we only measure. This is the
// true ceiling for the funding tx (it counts the funder input + change, unlike
// the output-only proxy in the batcher's measure-block-ceiling.ts).
// ─────────────────────────────────────────────────────────────────────────────

import "@midnight-ntwrk/onchain-runtime-v3";
process.env.MIDNIGHT_STORAGE_PASSWORD ??= "YourPasswordMy1!";

import { setNetworkId } from "@midnight-ntwrk/midnight-js-network-id";
setNetworkId("undeployed");

import { LedgerParameters } from "@midnight-ntwrk/ledger-v8";
import * as Rx from "rxjs";

import {
  MASTER_SEED,
  NIGHT_COLOR,
  buildWallet,
  randomSeed,
  waitForShieldedSync,
  waitForDust,
  sleep,
} from "./src/midnight.ts";

const MAX_K = Number(process.argv[2] ?? 40);
const params = LedgerParameters.initialParameters();
const BLOCK_USAGE_LIMIT = 200_000;

async function main() {
  console.log(`Building master wallet (seed 0x..01) and waiting for DUST + sync…`);
  const master = await buildWallet(MASTER_SEED);
  await waitForDust(master.result.wallet);
  await waitForShieldedSync(master.result.wallet);
  console.log(`Master ready.\n`);

  // Throwaway recipients — distinct addresses so each output is independent.
  const recipients = [];
  for (let i = 0; i < MAX_K; i++) recipients.push(await buildWallet(randomSeed()));
  console.log(`Built ${recipients.length} throwaway recipient wallets.\n`);

  console.log("K  | block_usage/200000 | bytes_written | serialized bytes | proves | fits");
  console.log("---+--------------------+---------------+------------------+--------+-----");

  let lastFit = 0;
  let firstFail = 0;
  // Each output amount is small + distinct (exact-coin semantics don't matter for a cost probe).
  for (let k = 1; k <= MAX_K; k++) {
    await waitForShieldedSync(master.result.wallet);
    const outputs = recipients.slice(0, k).map((r, i) => ({
      type: NIGHT_COLOR,
      receiverAddress: r.shieldedAddress,
      amount: BigInt(1000 + i),
    }));
    const ttl = new Date(Date.now() + 10 * 60_000);
    let proves = true;
    let fits = true;
    let blockUsage = 0;
    let bytesWritten = 0;
    let serialized = 0;
    try {
      const recipe = await (master.result.wallet as any).transferTransaction(
        [{ type: "shielded", outputs }],
        { shieldedSecretKeys: master.result.zswapSecretKeys, dustSecretKey: master.result.dustSecretKey },
        { ttl },
      );
      // finalizeTransaction PROVES on the live proof server (same proving a submit does).
      const finalized = await (master.result.wallet as any).finalizeTransaction(recipe.transaction ?? recipe);
      const cost = finalized.cost(params);
      blockUsage = Number(cost.blockUsage);
      bytesWritten = Number(cost.bytesWritten ?? 0);
      serialized = (finalized.serialize() as Uint8Array).length;
      try {
        params.normalizeFullness(cost);
      } catch {
        fits = false;
      }
      // CRITICAL: revert the recipe so the wallet doesn't lock these coins as pending.
      try {
        await (master.result.wallet as any).revertTransaction?.(finalized);
      } catch {
        /* best-effort */
      }
    } catch (e) {
      proves = false;
      fits = false;
      const msg = e instanceof Error ? e.message : String(e);
      console.log(
        `${String(k).padStart(2)} | ${"PROOF/BUILD FAILED".padEnd(18)} | ${"-".padStart(13)} | ${"-".padStart(16)} |   NO   |  NO   <- ${msg.slice(0, 80)}`,
      );
      firstFail = k;
      break;
    }
    console.log(
      `${String(k).padStart(2)} | ${String(blockUsage).padStart(7)} / 200000 | ${String(bytesWritten).padStart(13)} | ${String(serialized).padStart(16)} | ${proves ? " yes" : "  NO"}   | ${fits ? "yes" : "NO"}`,
    );
    if (fits && proves) lastFit = k;
    else {
      firstFail = k;
      break;
    }
    await sleep(500);
  }

  console.log("\n────────────────────────────────────────────────────────────");
  console.log(`block_usage budget per block          : ${BLOCK_USAGE_LIMIT}`);
  console.log(`MAX safe NIGHT outputs per funding tx  : ${lastFit}` + (firstFail ? `  (K=${firstFail} fails)` : ""));
  console.log(`Recommended FUND_CHUNK_SIZE            : ${Math.max(1, lastFit - 2)}  (a couple below the ceiling for change/DUST jitter)`);
  console.log("────────────────────────────────────────────────────────────");

  // Stop wallets so the process can exit.
  await master.result.wallet.stop().catch(() => {});
  for (const r of recipients) await r.result.wallet.stop().catch(() => {});
  process.exit(0);
}

main().catch((e) => {
  console.error("measure failed:", e);
  process.exit(1);
});
