// Phase C: operator lifecycle — the "hard parts" of the A–G state machine, driven
// against the test stack's Midnight IN-PROCESS (we import the operator's real
// deploy/wallet/offer/exchange/cancel/withdraw functions and let them connect to the
// stack — the proven gate.ts pattern), so no operator service is co-launched. Every
// proven tx is submitted via the balancing batcher (:3334) in the test stack.
//
// Each scenario starts with redeploy(), which calls store.resetForRedeploy() — a
// CLEAN buyer/offer slate while keeping the warm master + funder pool — so the
// scenarios are isolated from one another. BATCH_LIMIT=4 keeps batch counts small.

// MUST be set before the operator's midnight.ts is imported (it reads them at load).
process.env["BATCH_LIMIT"] ??= "4";
process.env["FUNDER_POOL_SIZE"] ??= "2";
process.env["MIDNIGHT_STORAGE_PASSWORD"] ??= "YourPasswordMy1!";

import { assert } from "../helpers.ts";

const PRICE = 10n;

/**
 * Lazy-load the operator engine. Dynamic imports (so the env above is set first) are
 * module-cached, so every scenario shares the SAME operator `store` singleton — the
 * master + funder pool warmed by the first scenario are reused by the rest.
 */
async function loadOperator() {
  const { redeploy } = await import("../../operator/src/deploy.ts");
  const { getMaster, getMasterProviders, initFunderPool, createAndFundBuyers } = await import(
    "../../operator/src/wallet-manager.ts"
  );
  const { buildOffers } = await import("../../operator/src/offer-builder.ts");
  const { exchangeAll } = await import("../../operator/src/exchange.ts");
  const { cancelAll } = await import("../../operator/src/cancel.ts");
  const { withdraw } = await import("../../operator/src/withdraw.ts");
  const { readOnChainCampaign } = await import("../../operator/src/midnight.ts");
  return {
    redeploy,
    getMaster,
    getMasterProviders,
    initFunderPool,
    createAndFundBuyers,
    buildOffers,
    exchangeAll,
    cancelAll,
    withdraw,
    readOnChainCampaign,
  };
}

/** Warm the master + a small funder pool once, then hand back the engine + providers. */
async function bootOperator() {
  const op = await loadOperator();
  await op.getMaster();
  await op.initFunderPool();
  const providers = await op.getMasterProviders();
  return { op, providers };
}

/** Poll the balancer (:3334) until it answers — its first dust wallet must be ready to submit. */
async function waitForBalancer(): Promise<void> {
  const url = process.env["BALANCER_URL"] ?? "http://localhost:3334";
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(2000) });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

/**
 * Build a proven, BOUND cancel offer for the [D] refund path: the holder spends `tokens`
 * TOKENX as the ONLY input (no output) — the mirror of real-buyer's buildProvenBuyerOffer
 * (NIGHT-in → TOKENX-out). The operator's `cancel` call absorbs this TOKENX and refunds the
 * NIGHT. In production Lace builds the identical shape via makeIntent([{TOKENX in}], [],
 * {payFees:false}); here we build it from the test buyer's local wallet so the refund path is
 * exercised headless. Uses findExactCoin, so the buyer must hold an exact `tokens`-TOKENX coin.
 */
async function buildProvenCancelOffer(buyer: any, tokens: bigint, contractAddress: string): Promise<Uint8Array> {
  const { tokenXColor, findExactCoin, ZswapOffer, Transaction, SEGMENT, waitForShieldedSync } = await import(
    "../../operator/src/midnight.ts"
  );
  const { getMasterProviders } = await import("../../operator/src/wallet-manager.ts");
  const providers = await getMasterProviders();
  const TOKENX = tokenXColor(contractAddress);
  const w = buyer.handle.result.wallet;
  await waitForShieldedSync(w);
  const { localState, coin } = await findExactCoin(w, TOKENX, tokens);
  const [, tokenInput] = localState.spend(buyer.handle.result.zswapSecretKeys, coin, SEGMENT);
  const tokenInputOffer = ZswapOffer.fromInput(tokenInput, TOKENX, tokens);
  // A bare TOKENX-input offer (no contract call, no output) — unbalanced on its own; it only
  // nets once merged with the `cancel` call. BOUND wire form (matches Lace makeIntent), so the
  // operator merges it binding⊕binding into the bound cancel call.
  const unproven: any = Transaction.fromParts("undeployed", tokenInputOffer, undefined, undefined);
  const proven: any = await providers.proofProvider.proveTx(unproven);
  return proven.bind().serialize() as Uint8Array;
}

/**
 * The headline "hard parts": multiple users + a SERIES of batches crossing 90% → lock.
 *   target 5, price 10, released → threshold90 = 4.
 *   5 buyers × 1 token, BATCH_LIMIT=4 → 2 batches:
 *     batch 1 = 4 tokens (sold 0<4 → intermediary-gated), crosses 90% (sold 4 ≥ 4),
 *     batch 2 = 1 token (sold 4 ≥ 4 → post-90% direct), reaches 5 = 100% → status locks.
 */
export async function multiBatchLifecycleTest(): Promise<void> {
  const { op, providers } = await bootOperator();

  const { contractAddress } = await op.redeploy({ price: PRICE, target: 5n, nightReleased: true, tokenName: "BatchLife" });

  await assert("deploy: target 5, threshold90 4, 0 sold, open", async () => {
    const c = await op.readOnChainCampaign(providers, contractAddress);
    return !!c && c.targetTokens === 5n && c.threshold90 === 4n && c.tokensSold === 0n && c.status === 0;
  });

  await op.createAndFundBuyers(5, 1, 1, PRICE);
  const offers = await op.buildOffers();
  await assert("offers: 5 pending exchange offers built", async () => offers.length === 5);

  // The exchange submits its proven tx via the balancing batcher (:3334) — wait for it.
  await waitForBalancer();

  // Execute — operator chunks into ceil(5/4) = 2 batches (batch 1 gated, batch 2 post-90%).
  const batches = await op.exchangeAll();
  await assert("exchange: ran as a SERIES of 2 batches", async () => batches.length === 2);

  await assert("lifecycle: tokensSold=5, exchangeCount=2, status LOCKED at 100%", async () => {
    const c = await op.readOnChainCampaign(providers, contractAddress);
    return !!c && c.tokensSold === 5n && c.exchangeCount === 2n && c.status === 1;
  });

  // Locked → a further exchange batch must be rejected by the contract.
  await assert("post-lock: a further exchange is rejected (sale locked)", async () => {
    try {
      await op.createAndFundBuyers(1, 1, 1, PRICE);
      await op.buildOffers();
      await op.exchangeAll();
      return false; // should have thrown (status != open)
    } catch {
      return true;
    }
  });
}

/**
 * Gate negative + cancel, on ONE pre-90% sale (target 10 → threshold90 9, so a single
 * token stays in the gated region):
 *   - a pre-90% exchange proven with the WRONG intermediary secret is rejected
 *     (proves the gate is real proof-of-knowledge, not a no-op) and applies nothing;
 *   - the SAME offer proven with the REAL secret succeeds (sold 0→1, still open);
 *   - the holder then cancels: TOKENX returned → NIGHT refunded, sold 1→0, cancelCount 1.
 */
export async function gateAndCancelTest(): Promise<void> {
  const { op, providers } = await bootOperator();

  const { contractAddress } = await op.redeploy({ price: PRICE, target: 10n, nightReleased: true, tokenName: "GateCancel" });
  await assert("gate/cancel deploy: target 10, threshold90 9, open", async () => {
    const c = await op.readOnChainCampaign(providers, contractAddress);
    return !!c && c.targetTokens === 10n && c.threshold90 === 9n && c.tokensSold === 0n && c.status === 0;
  });

  await op.createAndFundBuyers(1, 1, 1, PRICE);
  await op.buildOffers();
  await waitForBalancer();

  // Wrong intermediary secret → the pre-90% gate (persistentHash([authSalt,secret]) ==
  // intermediaryAuth) must reject; the offer stays pending and nothing lands on-chain.
  const wrongSecret = crypto.getRandomValues(new Uint8Array(32));
  await assert("gate: pre-90% exchange with the WRONG intermediary secret is rejected", async () => {
    try {
      await op.exchangeAll(undefined, { overrideIntermediarySecret: wrongSecret });
      return false; // should have thrown
    } catch {
      const c = await op.readOnChainCampaign(providers, contractAddress);
      return !!c && c.tokensSold === 0n; // nothing applied
    }
  });

  // Same pending offer, REAL secret → succeeds. sold 0→1, still < threshold90 → open.
  await assert("gate: the SAME offer with the REAL secret succeeds (sold 1, still open)", async () => {
    await op.exchangeAll();
    const c = await op.readOnChainCampaign(providers, contractAddress);
    return !!c && c.tokensSold === 1n && c.status === 0;
  });

  // Cancel (<100%): the holder returns TOKENX and is refunded NIGHT; counters decrement.
  await assert("cancel: holder returns TOKENX → NIGHT refund, sold 1→0, cancelCount 1", async () => {
    await op.cancelAll();
    const c = await op.readOnChainCampaign(providers, contractAddress);
    return !!c && c.tokensSold === 0n && c.cancelCount === 1n && c.status === 0;
  });
}

/**
 * Withdraw — RELEASED mode (nightMode==1): owner may drain the NIGHT vault once locked.
 *   target 1, released → 1 buyer ×1 token locks at 100%; withdraw drains nightReceived→0.
 */
export async function withdrawReleasedTest(): Promise<void> {
  const { op, providers } = await bootOperator();

  const { contractAddress } = await op.redeploy({ price: PRICE, target: 1n, nightReleased: true, tokenName: "WdRelease" });
  await op.createAndFundBuyers(1, 1, 1, PRICE);
  await op.buildOffers();
  await waitForBalancer();
  await op.exchangeAll(); // 1 token = 100% → locks

  let lockedNight = 0n;
  await assert("withdraw(released): sale LOCKED at 100% with NIGHT in the vault", async () => {
    const c = await op.readOnChainCampaign(providers, contractAddress);
    if (!c) return false;
    lockedNight = c.nightReceived;
    return c.status === 1 && c.tokensSold === 1n && c.nightReceived === PRICE && c.nightMode === 1;
  });

  await assert("withdraw(released): owner drains the NIGHT vault (nightReceived → 0)", async () => {
    const res = await op.withdraw();
    const c = await op.readOnChainCampaign(providers, contractAddress);
    return !!c && c.nightReceived === 0n && res.totalNight === lockedNight;
  });
}

/**
 * Withdraw — FROZEN / pump.fun mode (nightMode==0): the NIGHT is locked forever; even
 * the owner cannot withdraw. This is "THE ONLY DIFFERENCE between the two mechanisms".
 *   target 1, nightReleased:false → lock at 100%, then withdraw() must be rejected.
 */
export async function withdrawFrozenTest(): Promise<void> {
  const { op, providers } = await bootOperator();

  const { contractAddress } = await op.redeploy({ price: PRICE, target: 1n, nightReleased: false, tokenName: "WdFrozen" });
  await op.createAndFundBuyers(1, 1, 1, PRICE);
  await op.buildOffers();
  await waitForBalancer();
  await op.exchangeAll(); // 1 token = 100% → locks

  await assert("withdraw(frozen): sale LOCKED at 100%, nightMode frozen (0)", async () => {
    const c = await op.readOnChainCampaign(providers, contractAddress);
    return !!c && c.status === 1 && c.tokensSold === 1n && c.nightMode === 0 && c.nightReceived === PRICE;
  });

  await assert("withdraw(frozen): owner withdraw is rejected — NIGHT stays in the vault", async () => {
    try {
      await op.withdraw();
      return false; // should have thrown (nightMode != 1)
    } catch {
      const c = await op.readOnChainCampaign(providers, contractAddress);
      return !!c && c.nightReceived === PRICE; // vault untouched
    }
  });
}

/**
 * Auto-batch at 90% (lifecycle step D) — the documented replacement for the manual
 * "Start 90% flow" button. The operator ACCUMULATES pending offers; autoBatchIfReady()
 * fires the batch series automatically once the accumulation reaches >= threshold90,
 * and is a no-op below it (and idempotent after firing).
 *   target 5 → threshold90 4. Accumulate 3 (< 4) → no fire; accumulate +1 (= 4) → fire
 *   one batch (sold 4, still OPEN at <100% so self-serve takes it the rest of the way).
 */
export async function autoBatchTriggerTest(): Promise<void> {
  const { op, providers } = await bootOperator();
  const { autoBatchIfReady } = await import("../../operator/src/exchange.ts");

  const { contractAddress } = await op.redeploy({ price: PRICE, target: 5n, nightReleased: true, tokenName: "AutoBatch" });

  // Accumulate 3 pending (< threshold90 4) — the trigger must NOT fire.
  await op.createAndFundBuyers(3, 1, 1, PRICE);
  await op.buildOffers();
  await waitForBalancer();
  await assert("auto-batch: below 90% accumulated → does NOT fire (nothing applied)", async () => {
    const ran = await autoBatchIfReady();
    const c = await op.readOnChainCampaign(providers, contractAddress);
    return ran === null && !!c && c.tokensSold === 0n && c.exchangeCount === 0n && c.status === 0;
  });

  // Accumulate 1 more (total 4 = threshold90) — the trigger fires the batch series; the
  // sale crosses 90% but stays OPEN (4 < target 5 → self-serve phase, not locked).
  await op.createAndFundBuyers(1, 1, 1, PRICE);
  await op.buildOffers();
  await assert("auto-batch: 90% accumulated → fires the batch (sold reaches threshold90, still open)", async () => {
    const ran = await autoBatchIfReady();
    const c = await op.readOnChainCampaign(providers, contractAddress);
    return Array.isArray(ran) && ran.length === 1 && !!c && c.tokensSold === 4n && c.exchangeCount === 1n && c.status === 0;
  });

  // Idempotent: a second call after the series ran is a no-op (fires exactly once).
  await assert("auto-batch: idempotent — does not re-fire after the series ran", async () => {
    const ran = await autoBatchIfReady();
    return ran === null;
  });
}

/**
 * Posted real-buyer offer through the PRODUCTION batch path. The buyer proves their own
 * offer (client-side), the operator validates it (the POST path) and accumulates it as a
 * pending offer carrying the proven bytes; exchangeAll then runs the DUAL-MODE batch —
 * it proves the gated exchange call and MERGES the POSTed proven offer (no operator-built
 * legs) — settling the real buyer in the gated region.
 */
export async function postedOfferBatchTest(): Promise<void> {
  const { op, providers } = await bootOperator();
  const { buildProvenBuyerOffer, validatePostedOffer, registerOfferNullifiers } = await import("../../operator/src/real-buyer.ts");
  const { store } = await import("../../operator/src/store.ts");
  const { readShieldedBalance, tokenXColor, waitForShieldedSync } = await import("../../operator/src/midnight.ts");

  const { contractAddress } = await op.redeploy({ price: PRICE, target: 10n, nightReleased: true, tokenName: "Posted" });
  const [buyer] = await op.createAndFundBuyers(1, 1, 1, PRICE);
  await waitForBalancer();

  // BUYER side: prove their own offer client-side; the operator validates it (the POST).
  const provenTx = await buildProvenBuyerOffer(buyer, 1n, PRICE, contractAddress);
  let nullifiers: string[] = [];
  await assert("posted-offer: validates (deserialize + price + deltas + wellFormed crypto) → nullifiers", async () => {
    ({ nullifiers } = validatePostedOffer(provenTx, 1n, PRICE, contractAddress)); // throws on a bad offer
    return nullifiers.length > 0;
  });

  // A FORGED / tampered offer is rejected by the crypto (wellFormed) check.
  await assert("posted-offer: a tampered offer is REJECTED (wellFormed/deserialize)", async () => {
    const bad = Uint8Array.from(provenTx);
    for (let i = 64; i < 96 && i < bad.length; i++) bad[i] ^= 0xff;
    try {
      validatePostedOffer(bad, 1n, PRICE, contractAddress);
      return false; // should have thrown
    } catch {
      return true;
    }
  });

  // Operator-local double-spend dedup: the same nullifier can't be accumulated twice.
  await assert("posted-offer: duplicate nullifier is rejected (no double-counting toward 90%)", async () => {
    registerOfferNullifiers(nullifiers); // first accept — ok
    try {
      registerOfferNullifiers(nullifiers); // same coin again — must reject
      return false;
    } catch {
      return true;
    }
  });

  // Accumulate it as a pending exchange offer carrying the proven bytes (what the node's
  // POST /api/offers does in production; this test drives the operator merge path directly).
  const id = store.nextOfferId();
  store.offers.set(id, { id, walletId: `posted-${id}`, tokens: 1n, night: PRICE, kind: "exchange", status: "pending", provenTx });

  // exchangeAll → DUAL-MODE batch: proves the gated exchange + MERGES the POSTed proven offer.
  await assert("posted-offer: dual-mode exchangeAll merges the POSTed proven offer → settled", async () => {
    const batches = await op.exchangeAll();
    const c = await op.readOnChainCampaign(providers, contractAddress);
    return batches.length === 1 && !!c && c.tokensSold === 1n && c.exchangeCount === 1n && c.status === 0;
  });

  await assert("posted-offer: buyer received 1 TOKENX on-chain", async () => {
    const w = buyer.handle.result.wallet;
    await waitForShieldedSync(w);
    return (await readShieldedBalance(w, tokenXColor(contractAddress))) === 1n;
  });
}

/**
 * [D]/[E] immediate settle — the wallet-first refund + ungated-buy paths the operator's
 * /api/settle-offer exposes. Unlike the 90% batch, each settles ONE buyer offer right away
 * (the node routes a cancel, or a post-90% buy, straight here):
 *   - [E] ungated buy: exchangeProvenBuyerOffers([offer]) settles a single buy immediately;
 *   - [D] refund:      cancelProvenBuyerOffer merges the holder's TOKENX-input offer into the
 *                      `cancel` call → refunds price·tokens shielded NIGHT to the holder's key.
 * One buyer buys 1 (sold 1), then refunds it (sold 0, cancelCount 1); we assert the refunded
 * NIGHT actually lands in the buyer's shielded balance — proving the recipient/encMap decode
 * from the bech32m address. (Partial refunds are a Lace coin-selection detail; the operator
 * code under test is identical, so a full single-token refund exercises it faithfully.)
 */
export async function immediateSettleTest(): Promise<void> {
  const { op, providers } = await bootOperator();
  const { buildProvenBuyerOffer, exchangeProvenBuyerOffers } = await import("../../operator/src/real-buyer.ts");
  const { cancelProvenBuyerOffer } = await import("../../operator/src/cancel.ts");
  const { readShieldedBalance, tokenXColor, NIGHT_COLOR, waitForShieldedSync } = await import(
    "../../operator/src/midnight.ts"
  );

  const { contractAddress } = await op.redeploy({ price: PRICE, target: 10n, nightReleased: true, tokenName: "Refund" });
  const [buyer] = await op.createAndFundBuyers(1, 1, 1, PRICE);
  await waitForBalancer();
  const TOKENX = tokenXColor(contractAddress);
  const w = buyer.handle.result.wallet;

  // [E] ungated buy — settle a SINGLE posted offer immediately (the operator path the node hits
  // for a post-90% buy; exchangeProvenBuyerOffers always carries the intermediary secret, so it
  // settles a single offer the same way the 90% batch settles many).
  const buyOffer = await buildProvenBuyerOffer(buyer, 1n, PRICE, contractAddress);
  await assert("immediate-buy: exchangeProvenBuyerOffers settles one offer (sold 1, exchangeCount 1, open)", async () => {
    await exchangeProvenBuyerOffers([buyOffer], 1n, PRICE);
    const c = await op.readOnChainCampaign(providers, contractAddress);
    return !!c && c.tokensSold === 1n && c.exchangeCount === 1n && c.status === 0;
  });
  await assert("immediate-buy: buyer received 1 TOKENX on-chain", async () => {
    await waitForShieldedSync(w);
    return (await readShieldedBalance(w, TOKENX)) === 1n;
  });

  // Capture the buyer's NIGHT before the refund so we assert the refund DELTA exactly (robust to
  // any funding buffer): the cancel must add exactly PRICE NIGHT to the buyer's shielded key.
  await waitForShieldedSync(w);
  const nightBefore = await readShieldedBalance(w, NIGHT_COLOR);

  // [D] refund — the holder spends their TOKENX (a TOKENX-input-only offer); the operator merges
  // it into the `cancel` call, which absorbs the TOKENX and refunds PRICE NIGHT to the buyer.
  const cancelOffer = await buildProvenCancelOffer(buyer, 1n, contractAddress);
  await assert("refund: cancelProvenBuyerOffer settles (sold 1→0, cancelCount 1, still open)", async () => {
    await cancelProvenBuyerOffer(cancelOffer, 1n, PRICE, buyer.shieldedAddress);
    const c = await op.readOnChainCampaign(providers, contractAddress);
    return !!c && c.tokensSold === 0n && c.cancelCount === 1n && c.status === 0;
  });
  await assert("refund: buyer returned the TOKENX (→ 0) and the PRICE NIGHT refund landed in their key", async () => {
    await waitForShieldedSync(w);
    const tokenx = await readShieldedBalance(w, TOKENX);
    const nightAfter = await readShieldedBalance(w, NIGHT_COLOR);
    return tokenx === 0n && nightAfter - nightBefore === PRICE;
  });
}

/**
 * Phase 4B chain liveness — the node indexes on-chain spent nullifiers (Midnight:Nullifier
 * primitive) + recent merkle roots (known-roots poller), and the operator's checkOfferLiveness
 * queries them so an offer referencing a SPENT coin or an UNKNOWN root is rejected before it
 * counts toward 90%. Verifies: a valid unsettled offer passes (root known, coin unspent);
 * then once it SETTLES, re-validating the same offer is rejected (its nullifier is now spent).
 */
export async function livenessTest(): Promise<void> {
  const { op, providers } = await bootOperator();
  const { buildProvenBuyerOffer, validatePostedOffer, checkOfferLiveness } = await import(
    "../../operator/src/real-buyer.ts"
  );
  const { store } = await import("../../operator/src/store.ts");

  const { contractAddress } = await op.redeploy({ price: PRICE, target: 10n, nightReleased: true, tokenName: "Liveness" });
  const [buyer] = await op.createAndFundBuyers(1, 1, 1, PRICE);
  await waitForBalancer();

  const provenTx = await buildProvenBuyerOffer(buyer, 1n, PRICE, contractAddress);
  const { nullifiers, inputRoots } = validatePostedOffer(provenTx, 1n, PRICE, contractAddress);

  // A valid, unsettled offer passes liveness: its coin is unspent and (once the known-roots
  // poller has scraped it — checkOfferLiveness retries for the lag) its root is known.
  await assert("liveness: valid unsettled offer passes (root known + coin unspent)", async () => {
    try {
      await checkOfferLiveness(nullifiers, inputRoots);
      return true;
    } catch (e) {
      console.log("  liveness threw:", (e as Error).message);
      return false;
    }
  });

  // Settle the offer (dual-mode batch) so its input nullifier is spent on chain.
  const id = store.nextOfferId();
  store.offers.set(id, { id, walletId: `posted-${id}`, tokens: 1n, night: PRICE, kind: "exchange", status: "pending", provenTx });
  await op.exchangeAll();
  await assert("liveness: the offer settled (sold 1)", async () => {
    const c = await op.readOnChainCampaign(providers, contractAddress);
    return !!c && c.tokensSold === 1n;
  });

  // The node's Midnight:Nullifier primitive indexes the spend (~18s sync delay); re-checking
  // liveness for the SAME offer must then REJECT it (coin already spent — double-spend guard).
  await assert("liveness: after settlement, re-validating is rejected (nullifier spent on chain)", async () => {
    for (let i = 0; i < 40; i++) {
      try {
        await checkOfferLiveness(nullifiers, inputRoots);
      } catch (e) {
        if (/already spent/.test((e as Error).message)) return true;
      }
      await new Promise((r) => setTimeout(r, 3_000));
    }
    return false;
  });
}
