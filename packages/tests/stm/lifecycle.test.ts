// Phase C: operator lifecycle — the "hard parts" (multiple users, a SERIES of
// batches, the 90% gate crossing, the 100% lock). Drives the operator's real engine
// IN-PROCESS (imports its deploy/wallet/offer/exchange functions and connects to the
// test stack's Midnight — the proven gate.ts pattern), so no operator service needs
// co-launching. BATCH_LIMIT=4 here so a handful of buyers spans multiple batches.

// MUST be set before the operator's midnight.ts is imported (it reads them at load).
process.env["BATCH_LIMIT"] ??= "4";
process.env["FUNDER_POOL_SIZE"] ??= "2";
process.env["MIDNIGHT_STORAGE_PASSWORD"] ??= "YourPasswordMy1!";

import { assert } from "../helpers.ts";

/**
 * Multi-user, multi-batch lifecycle:
 *   target 5, price 10, released → threshold90 = 4.
 *   5 buyers × 1 token, BATCH_LIMIT=4 → 2 batches:
 *     batch 1 = 4 tokens (sold 0<4 → intermediary-gated), crosses 90% (sold 4 ≥ 4),
 *     batch 2 = 1 token (sold 4 ≥ 4 → post-90% direct), reaches 5 = 100% → status locks.
 */
export async function multiBatchLifecycleTest(): Promise<void> {
  // Dynamic imports so the env above is set before the operator modules load.
  const { redeploy } = await import("../../operator/src/deploy.ts");
  const { getMaster, getMasterProviders, initFunderPool, createAndFundBuyers } = await import(
    "../../operator/src/wallet-manager.ts"
  );
  const { buildOffers } = await import("../../operator/src/offer-builder.ts");
  const { exchangeAll } = await import("../../operator/src/exchange.ts");
  const { readOnChainCampaign } = await import("../../operator/src/midnight.ts");

  // Warm the master + a small funder pool (so we can fund the buyers).
  await getMaster();
  await initFunderPool();
  const providers = await getMasterProviders();

  // Deploy a fresh target-5 released sale (threshold90 = 4).
  const { contractAddress } = await redeploy({ price: 10n, target: 5n, nightReleased: true, tokenName: "BatchLife" });

  await assert("deploy: target 5, threshold90 4, 0 sold, open", async () => {
    const c = await readOnChainCampaign(providers, contractAddress);
    return !!c && c.targetTokens === 5n && c.threshold90 === 4n && c.tokensSold === 0n && c.status === 0;
  });

  // 5 buyers × 1 token (each funded price·1 = 10 NIGHT).
  await createAndFundBuyers(5, 1, 1, 10n);
  const offers = await buildOffers();
  await assert("offers: 5 pending exchange offers built", async () => offers.length === 5);

  // The exchange submits its proven tx via the balancing batcher (:3334) — wait for it.
  const balUrl = process.env["BALANCER_URL"] ?? "http://localhost:3334";
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(balUrl, { signal: AbortSignal.timeout(2000) });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  // Execute — operator chunks into ceil(5/4) = 2 batches (batch 1 gated, batch 2 post-90%).
  const batches = await exchangeAll();
  await assert("exchange: ran as a SERIES of 2 batches", async () => batches.length === 2);

  await assert("lifecycle: tokensSold=5, exchangeCount=2, status LOCKED at 100%", async () => {
    const c = await readOnChainCampaign(providers, contractAddress);
    return !!c && c.tokensSold === 5n && c.exchangeCount === 2n && c.status === 1;
  });

  // Locked → a further exchange batch must be rejected by the contract.
  await assert("post-lock: a further exchange is rejected (sale locked)", async () => {
    try {
      await createAndFundBuyers(1, 1, 1, 10n);
      await buildOffers();
      await exchangeAll();
      return false; // should have thrown (status != open)
    } catch {
      return true;
    }
  });
}
