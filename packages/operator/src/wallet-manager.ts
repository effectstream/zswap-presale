/**
 * wallet-manager.ts — owns the master (operator) wallet and all buyer wallets.
 *
 * Reuses gate.ts's wallet build + funding mechanism. The master wallet is built
 * once and kept alive (its providers prove/balance/submit every settle/redeem).
 * Buyer wallets are created on demand and funded with EXACTLY price·tickets NIGHT
 * so settle's "Σ inputs == totalNight" assertion holds.
 */

import { store, type WalletRecord } from "./store.ts";
import { emit } from "./events.ts";
import {
  MASTER_SEED,
  NIGHT_COLOR,
  FUNDER_POOL_SIZE,
  FUND_CHUNK_SIZE,
  FUNDER_SEED_NIGHT,
  FUNDER_DUST_NIGHT,
  FUNDER_DUST_PREREG_WAIT_MS,
  FUNDER_DUST_TIMEOUT_MS,
  buildWallet,
  buildProviders,
  fundShielded,
  fundShieldedMulti,
  fundUnshieldedMulti,
  fundFunderSeed,
  unshieldedAddressOf,
  bootstrapFunderDust,
  randomSeed,
  readShieldedBalance,
  readDustBalance,
  waitForShieldedAmount,
  waitForShieldedSync,
  waitForUnshieldedNight,
  waitForDust,
  stopWallet,
  type ManagedWallet,
} from "./midnight.ts";

let masterProvidersCache: any = null;

/** Build (once) and return the genesis-funded master wallet record. */
export async function getMaster(): Promise<WalletRecord> {
  if (store.master) return store.master;
  emit("wallet", "building master wallet (seed 0x..01)…");
  const handle = await buildWallet(MASTER_SEED);
  const rec: WalletRecord = {
    id: "master",
    label: "operator",
    role: "master",
    seed: MASTER_SEED,
    shieldedAddress: handle.shieldedAddressString,
    tickets: 0n,
    fundedNight: 0n,
    hasDust: true, // genesis wallet is dust-funded — it can submit/pay fees
    handle,
  };
  store.wallets.set(rec.id, rec);
  store.master = rec;
  masterProvidersCache = buildProviders(handle.result);
  // Make sure the master has DUST to pay fees before we do anything.
  emit("wallet", "waiting for master DUST to sync…");
  await waitForDust(handle.result.wallet);
  emit("wallet", "master ready (DUST available)");
  return rec;
}

/** Providers for the master wallet (prove/balance/submit/read on-chain). */
export async function getMasterProviders(): Promise<any> {
  if (!masterProvidersCache) await getMaster();
  return masterProvidersCache;
}

/**
 * Build the funder pool at STARTUP. The pool = the genesis master (id "master")
 * plus `FUNDER_POOL_SIZE - 1` secondary funders (random seeds, ids f1..fN). In
 * ONE combined master tx each secondary is seeded with shielded NIGHT (to pay
 * OUT to buyers) AND unshielded NIGHT (to generate DUST for its own fees).
 *
 * DUST BOOTSTRAP (validated against this undeployed local stack — see probe-dust2.ts):
 * the genesis master is dust-funded; secondaries are made dust-capable on their own.
 * DUST is generated from UNSHIELDED NIGHT that's been *registered for dust generation*
 * and accrues over time. So each secondary is seeded with unshielded NIGHT, then its
 * NIGHT is registered for dust (bootstrapFunderDust): the registration self-funds its
 * own fee from the generationless dust the NIGHT accrues in the first ~30s, then dust
 * accrues fast (≈4 DUST/sec for the 5e11-STARS seed — far above any tx fee). Each
 * secondary that acquires dust gets `hasDust=true` and JOINS the parallel submission
 * set. The bootstrap is timeout-guarded (FUNDER_DUST_TIMEOUT_MS) so startup can't hang;
 * a secondary that (somehow) fails stays seeded + visible but is skipped for submission
 * (the master carries its chunks). Normally all f1..f4 end up dust-capable.
 *
 * Idempotent: a second call is a no-op once the pool is ready.
 */
export async function initFunderPool(): Promise<WalletRecord[]> {
  if (store.funderPoolReady) return store.funders();
  const master = await getMaster();
  const secondaryCount = Math.max(0, FUNDER_POOL_SIZE - 1);
  if (secondaryCount === 0) {
    store.funderPoolReady = true;
    emit("funder", "funder pool = master only (FUNDER_POOL_SIZE=1); no secondaries to seed");
    return [];
  }

  emit(
    "funder",
    `seeding funder pool: ${secondaryCount} secondary funder(s), ${FUNDER_SEED_NIGHT} shielded + ${FUNDER_DUST_NIGHT} unshielded NIGHT each…`,
  );

  // Build the secondary funder wallets (random seeds).
  const secondaries: WalletRecord[] = [];
  for (let i = 0; i < secondaryCount; i++) {
    const seed = randomSeed();
    const handle = await buildWallet(seed);
    const id = store.nextFunderId();
    const rec: WalletRecord = {
      id,
      label: `funder ${id}`,
      role: "funder",
      seed,
      shieldedAddress: handle.shieldedAddressString,
      tickets: 0n,
      fundedNight: 0n,
      hasDust: false,
      handle,
    };
    store.wallets.set(id, rec);
    secondaries.push(rec);
    emit("funder", `built funder ${id}`, { walletId: id, shieldedAddress: rec.shieldedAddress });
  }

  // Master needs enough NIGHT (shielded + unshielded) to seed them all.
  const totalShielded = FUNDER_SEED_NIGHT * BigInt(secondaryCount);
  await waitForShieldedAmount(master.handle.result.wallet, NIGHT_COLOR, totalShielded, 600_000, (bal) =>
    emit("funder", `master NIGHT balance=${bal} (need >= ${totalShielded} to seed pool)`),
  );

  // Seed the secondaries. Prefer ONE combined tx (shielded payout + unshielded
  // dust in a single block); if the combined unshielded/shielded tx is rejected
  // on this stack, fall back to two separate multi-output txs (both individually
  // validated: fundShieldedMulti + fundUnshieldedMulti).
  try {
    await fundFunderSeed(
      master.handle.result,
      secondaries.map((rec) => ({
        shieldedAddress: rec.handle.shieldedAddress,
        unshieldedAddress: unshieldedAddressOf(rec.handle.result),
      })),
      FUNDER_SEED_NIGHT,
      FUNDER_DUST_NIGHT,
      (m) => emit("funder", m),
    );
  } catch (e) {
    emit("funder", `combined seed failed (${e instanceof Error ? e.message : e}); falling back to two txs (shielded, then unshielded)`);
    await fundShieldedMulti(
      master.handle.result,
      secondaries.map((rec) => ({ address: rec.handle.shieldedAddress, amount: FUNDER_SEED_NIGHT })),
      (m) => emit("funder", m),
    );
    await fundUnshieldedMulti(
      master.handle.result,
      secondaries.map((rec) => ({ address: unshieldedAddressOf(rec.handle.result), amount: FUNDER_DUST_NIGHT })),
      (m) => emit("funder", m),
    );
  }

  // Wait for every secondary to observe BOTH allocations: its shielded payout
  // NIGHT (to pay out to buyers) and its unshielded NIGHT (to generate dust).
  await Promise.all(
    secondaries.map(async (rec) => {
      await Promise.all([
        waitForShieldedAmount(rec.handle.result.wallet, NIGHT_COLOR, FUNDER_SEED_NIGHT, 600_000, (bal) =>
          emit("funder", `${rec.id} shielded NIGHT=${bal} (want >= ${FUNDER_SEED_NIGHT})`, { walletId: rec.id }),
        ),
        waitForUnshieldedNight(rec.handle.result.wallet, FUNDER_DUST_NIGHT, 600_000, (bal) =>
          emit("funder", `${rec.id} unshielded NIGHT=${bal} (want >= ${FUNDER_DUST_NIGHT}, for dust)`, {
            walletId: rec.id,
          }),
        ),
      ]);
      rec.fundedNight = FUNDER_SEED_NIGHT;
    }),
  );

  // Make every secondary DUST-capable (register its NIGHT for dust generation +
  // wait for accrual). Timeout-guarded so startup can't hang; runs concurrently.
  emit(
    "funder",
    `bootstrapping dust for ${secondaryCount} secondaries (pre-reg wait ${FUNDER_DUST_PREREG_WAIT_MS}ms, budget ${FUNDER_DUST_TIMEOUT_MS}ms each)…`,
  );
  await Promise.all(secondaries.map((rec) => tryBootstrapDust(rec)));

  store.funderPoolReady = true;
  const dustCapable = [master, ...secondaries].filter((f) => f.hasDust).map((f) => f.id);
  emit(
    "funder",
    `funder pool ready: master + ${secondaryCount} secondaries built. dust-capable (can submit in parallel): [${dustCapable.join(", ")}]`,
  );
  return store.funders();
}

/**
 * Make a secondary funder DUST-capable, under FUNDER_DUST_TIMEOUT_MS. Registers
 * its unshielded NIGHT for dust generation (the registration self-funds its own
 * fee from accrued generationless dust — see bootstrapFunderDust) and waits for
 * dust to accrue. Sets rec.hasDust. NEVER throws / NEVER hangs (so startup is
 * safe): on timeout the secondary stays hasDust=false and is skipped for
 * submission (the master carries its chunks). Logs accrual time on success.
 */
async function tryBootstrapDust(rec: WalletRecord): Promise<void> {
  const t0 = Date.now();
  const deadline = (async () => {
    await sleepMs(FUNDER_DUST_TIMEOUT_MS);
    return "timeout" as const;
  })();
  const work = (async () => {
    try {
      const dust = await bootstrapFunderDust(rec.handle.result, {
        preRegWaitMs: FUNDER_DUST_PREREG_WAIT_MS,
        // Leave headroom for the pre-reg wait + proving inside the overall budget.
        dustWaitMs: Math.max(30_000, FUNDER_DUST_TIMEOUT_MS - FUNDER_DUST_PREREG_WAIT_MS),
        onLog: (m) => emit("funder", `${rec.id} dust: ${m}`, { walletId: rec.id }),
      });
      return dust > 0n ? ("dust" as const) : ("no-dust" as const);
    } catch (e) {
      emit("funder", `${rec.id} dust bootstrap error: ${e instanceof Error ? e.message : e}`, { walletId: rec.id });
      return "no-dust" as const;
    }
  })();
  const outcome = await Promise.race([work, deadline]);
  // Double-check the live dust balance (the race may have lost to the deadline
  // even though dust actually landed a moment later).
  const dustNow = await readDustBalance(rec.handle.result.wallet).catch(() => 0n);
  rec.hasDust = outcome === "dust" || dustNow > 0n;
  const tookS = ((Date.now() - t0) / 1000).toFixed(1);
  if (rec.hasDust) {
    emit("funder", `${rec.id} acquired DUST=${dustNow} after ${tookS}s → joins parallel submission set`, {
      walletId: rec.id,
    });
  } else {
    emit(
      "funder",
      `${rec.id} could NOT bootstrap dust within ${FUNDER_DUST_TIMEOUT_MS}ms (${outcome}); seeded + visible but skipped for submission (master carries its chunks)`,
      { walletId: rec.id },
    );
  }
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Funders that can SUBMIT funding txs (i.e. hold DUST to pay fees): always the
 * master, plus any secondary that bootstrapped dust. Secondaries without dust are
 * intentionally excluded — they can't pay fees on this stack (see initFunderPool).
 */
function fundingWallets(): WalletRecord[] {
  const out: WalletRecord[] = [];
  if (store.master?.hasDust) out.push(store.master);
  out.push(...store.funders().filter((f) => f.hasDust));
  // Master is always present even if (somehow) flagged dustless — it's genesis.
  if (out.length === 0 && store.master) out.push(store.master);
  return out;
}

/** Create N buyer wallets (no funding). Returns the new records. */
export async function createBuyers(count: number, labelPrefix = "buyer"): Promise<WalletRecord[]> {
  const out: WalletRecord[] = [];
  for (let i = 0; i < count; i++) {
    const seed = randomSeed();
    const handle = await buildWallet(seed);
    const id = store.nextWalletId();
    const rec: WalletRecord = {
      id,
      label: `${labelPrefix} ${id}`,
      role: "buyer",
      seed,
      shieldedAddress: handle.shieldedAddressString,
      tickets: 0n,
      fundedNight: 0n,
      handle,
    };
    store.wallets.set(id, rec);
    out.push(rec);
    emit("wallet", `created buyer ${id}`, { walletId: id, shieldedAddress: rec.shieldedAddress });
  }
  return out;
}

/**
 * Fund a buyer with EXACTLY `night` NIGHT (one coin of that value). The master
 * sends it; we wait until the buyer's wallet observes the coin. Updates the
 * record's fundedNight.
 */
export async function fundBuyer(rec: WalletRecord, night: bigint): Promise<void> {
  const master = await getMaster();
  // Ensure master has at least this much NIGHT before transferring.
  await waitForShieldedAmount(master.handle.result.wallet, NIGHT_COLOR, night, 600_000, (bal) =>
    emit("fund", `master NIGHT balance=${bal} (need >= ${night})`, { walletId: rec.id }),
  );
  emit("fund", `funding ${rec.id} with ${night} NIGHT…`, { walletId: rec.id, night });
  await fundShielded(master.handle.result, rec.handle.shieldedAddress, night, (m) =>
    emit("fund", m, { walletId: rec.id }),
  );
  // Wait for the buyer to receive the full amount.
  await waitForShieldedAmount(rec.handle.result.wallet, NIGHT_COLOR, night, 600_000, (bal) =>
    emit("fund", `${rec.id} NIGHT balance=${bal} (want >= ${night})`, { walletId: rec.id }),
  );
  rec.fundedNight = (rec.fundedNight ?? 0n) + night;
  emit("fund", `${rec.id} funded with ${night} NIGHT`, { walletId: rec.id, night });
}

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

/** One buyer + the EXACT NIGHT amount (price·tickets) it should be funded with. */
export interface FundTarget {
  rec: WalletRecord;
  night: bigint;
}

/**
 * Fund many buyers fast: round-robin, multi-output, concurrent across the funder
 * pool. Each buyer gets EXACTLY `night` NIGHT (one coin), preserving the
 * exact-coin-per-buyer rule that settle depends on.
 *
 * Mechanism:
 *  - Chunk the targets into groups of ≤ FUND_CHUNK_SIZE (one `fundShieldedMulti`
 *    per chunk; chunk size stays under the per-block proof ceiling).
 *  - Assign chunks round-robin to the funders (master + secondary pool).
 *  - Run funders concurrently; each funder runs ITS chunks sequentially so it
 *    never races its own change coin (fundShieldedMulti waits for strict sync,
 *    which only completes once the prior tx's change has landed + re-synced).
 *  - Wait for every buyer to observe its exact coin.
 */
export async function fundBuyers(targets: FundTarget[]): Promise<void> {
  if (targets.length === 0) return;
  // Ensure the funder pool exists (no-op if already seeded at startup).
  await initFunderPool();

  const funders = fundingWallets();
  const chunks = chunk(targets, FUND_CHUNK_SIZE);

  // Round-robin: funder i owns chunks i, i+F, i+2F, …
  const perFunder: { funder: WalletRecord; chunks: FundTarget[][] }[] = funders.map((f) => ({
    funder: f,
    chunks: [],
  }));
  chunks.forEach((c, i) => perFunder[i % funders.length].chunks.push(c));

  const activeFunders = perFunder.filter((p) => p.chunks.length > 0);
  emit(
    "fund",
    `funding ${targets.length} buyer(s): ${chunks.length} chunk(s) of <=${FUND_CHUNK_SIZE}, ` +
      `round-robin across ${activeFunders.length} funder(s) [${activeFunders.map((p) => p.funder.id).join(", ")}]`,
  );

  // Each funder processes ITS chunks sequentially; funders run in parallel.
  await Promise.all(
    activeFunders.map(async ({ funder, chunks: myChunks }) => {
      for (let ci = 0; ci < myChunks.length; ci++) {
        const group = myChunks[ci];
        const outputs = group.map((t) => ({ address: t.rec.handle.shieldedAddress, amount: t.night }));
        const total = outputs.reduce((a, o) => a + o.amount, 0n);
        // A funder must hold enough NIGHT for this chunk (it waits for its prior
        // change to re-sync first — fundShieldedMulti's waitForShieldedSync).
        await waitForShieldedAmount(funder.handle.result.wallet, NIGHT_COLOR, total, 600_000, (bal) =>
          emit("fund", `${funder.id} NIGHT balance=${bal} (need >= ${total} for chunk ${ci + 1}/${myChunks.length})`, {
            walletId: funder.id,
          }),
        );
        emit(
          "fund",
          `${funder.id} funding chunk ${ci + 1}/${myChunks.length}: ${group.length} buyers (${group
            .map((t) => t.rec.id)
            .join(",")}), total ${total} NIGHT`,
          { walletId: funder.id },
        );
        await fundShieldedMulti(funder.handle.result, outputs, (m) => emit("fund", m, { walletId: funder.id }));
        for (const t of group) t.rec.fundedNight = (t.rec.fundedNight ?? 0n) + t.night;
      }
    }),
  );

  // Wait for every buyer to observe its exact coin (so offers/build can proceed).
  emit("fund", `all funding txs submitted; waiting for ${targets.length} buyer(s) to observe coins…`);
  await Promise.all(
    targets.map(async ({ rec, night }) => {
      await waitForShieldedSync(rec.handle.result.wallet);
      await waitForShieldedAmount(rec.handle.result.wallet, NIGHT_COLOR, night, 600_000, (bal) =>
        emit("fund", `${rec.id} NIGHT balance=${bal} (want >= ${night})`, { walletId: rec.id }),
      );
    }),
  );
  emit("fund", `funding complete: ${targets.length} buyer(s) funded`);
}

/**
 * Batch-create N buyers and fund each with price·tokens NIGHT (tokens random in
 * [min,max]). Funding is round-robin + multi-output + concurrent across the funder
 * pool (see fundBuyers) — the per-funder change-serialization keeps each funder
 * from racing its own coin.
 */
export async function createAndFundBuyers(
  count: number,
  minTokens: number,
  maxTokens: number,
  price: bigint, // NIGHT per FULL token
  scale: bigint, // base units per full token (10^decimals)
): Promise<WalletRecord[]> {
  const created = await createBuyers(count);
  const targets: FundTarget[] = created.map((rec) => {
    const tickets = BigInt(minTokens + Math.floor(Math.random() * (maxTokens - minTokens + 1)));
    rec.tokens = tickets * scale; // store the buyer's intended TOKENX in BASE units
    return { rec, night: price * tickets }; // NIGHT to fund = price · full tokens
  });
  await fundBuyers(targets);
  return created;
}

/** Per-wallet live balances (NIGHT / TOKENX), read from the wallet state. */
export async function walletBalances(
  rec: WalletRecord,
  tokenXCol: any,
): Promise<{ night: bigint; tokens: bigint }> {
  const w = rec.handle.result.wallet;
  const [night, tokens] = await Promise.all([
    readShieldedBalance(w, NIGHT_COLOR),
    readShieldedBalance(w, tokenXCol),
  ]);
  return { night, tokens };
}

export async function stopAllBuyers(): Promise<void> {
  for (const rec of store.buyers()) {
    await stopWallet(rec.handle);
  }
}

export type { ManagedWallet };
