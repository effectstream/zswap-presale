/**
 * exchange.ts — the generalized atomic batch exchange (NIGHT → TOKENX).
 *
 * This is the load-bearing guaranteed-only construction preserved verbatim from
 * the old settle.ts: ONE exchange(totalToken, totalNight) call merged with MANY
 * buyer legs (each = NIGHT input + self-addressed TOKENX output), all folded into
 * the single GUARANTEED offer (segment 0). The only changes vs the old flow are
 * the circuitId ("exchange"), the args ([totalToken, totalNight]), the token color
 * (TOKENX), and that the CompiledContract + private state carry the REAL
 * intermediary secret so the pre-90% gate (`intermediary_secret()` proof-of-
 * knowledge) passes (the master is the intermediary in the test).
 *
 * Buyers per tx are capped at BATCH_LIMIT (≤16); N buyers ⇒ ceil(N/16) exchange
 * txs, each its own block, each advancing tokensSold / exchangeCount.
 */

import { store, type WalletRecord, type ExchangeRecord } from "./store.ts";
import { emit } from "./events.ts";
import { getCompiledContract } from "./contract.ts";
import { createWitnesses } from "@midnight-preorder/contract-preorder";
import {
  BATCH_LIMIT,
  networkUrls,
  PRIVATE_STATE_ID,
  SEGMENT,
  tokenXColor,
  createShieldedCoinInfo,
  findExactCoin,
  readOnChainCampaign,
  submitViaBalancer,
  waitForShieldedSync,
  sleep,
  // ledger primitives
  ZswapOutput,
  ZswapOffer,
  ContractCallPrototype,
  LedgerContractState,
  Intent,
  Transaction,
  communicationCommitmentRandomness,
  createUnprovenCallTx,
  type RawTokenType,
  type UnprovenOffer,
} from "./midnight.ts";
import { getMaster, getMasterProviders } from "./wallet-manager.ts";
import { getDb } from "./db.ts";
import { getPendingOffers, deleteOffer, markBatchStarted, deleteBatchState } from "@midnight-preorder/database";

/** The durable POSTed exchange offers for `contractAddress`, mapped to the in-memory batch shape
    (proven_tx hex → bytes). SIM offers stay in store.offers; these come from the node's DB and survive
    an operator restart. `dbId` tags them so the settled rows get DELETEd after a batch lands. */
async function fetchDbPending(contractAddress: string): Promise<any[]> {
  const rows: any[] = await getPendingOffers.run({ contract_address: contractAddress }, getDb());
  return rows
    .filter((r) => (r.kind ?? "exchange") === "exchange")
    .map((r) => ({
      walletId: `posted-${r.id}`,
      tokens: BigInt(r.tokens),
      night: BigInt(r.night),
      provenTx: new Uint8Array(Buffer.from(String(r.proven_tx), "hex")),
      buyerAddress: r.buyer_address ?? undefined,
      kind: "exchange" as const,
      status: "pending" as const,
      dbId: String(r.id),
    }));
}

const VERIFY_TIMEOUT_MS = 180_000;

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

export interface BatchResult {
  buyers: string[];
  totalToken: bigint;
  totalNight: bigint;
  blockHash: string;
}

/**
 * Exchange every pending exchange-offer (optionally restricted to `walletIds`) in
 * batches of ≤16. Returns one BatchResult per submitted block.
 */
export async function exchangeAll(
  walletIds?: string[],
  // TEST-ONLY: override the intermediary secret used for proving. When set to a
  // WRONG secret, the pre-90% gate (persistentHash([authSalt, secret]) ==
  // intermediaryAuth) must FAIL — this is how Spike A proves the gate is real
  // authentication, not a no-op. Never set in normal operation.
  opts?: { overrideIntermediarySecret?: Uint8Array },
): Promise<BatchResult[]> {
  const master = await getMaster();
  const providers = await getMasterProviders();
  const contractAddress = store.contractAddress;
  const TOKENX_COLOR: RawTokenType = tokenXColor(contractAddress);

  // Pending exchange-offers = in-memory (SIM legs, plus any POSTed offer carrying provenTx) + durable
  // POSTed offers from the node DB. exchangeOneBatch routes each: provenTx → merged as a proven offer;
  // no provenTx → its SIM legs are built. A walletIds filter narrows to specific wallets (applies to both).
  let pending: any[] = [...store.pendingOffers("exchange"), ...(await fetchDbPending(contractAddress))];
  if (walletIds && walletIds.length) {
    const set = new Set(walletIds);
    pending = pending.filter((o) => set.has(o.walletId));
  }
  if (!pending.length) throw new Error("no pending exchange offers to exchange");

  const batches = chunk(pending, BATCH_LIMIT);
  emit("exchange", `exchanging ${pending.length} offer(s) in ${batches.length} batch(es) of <=${BATCH_LIMIT}`);

  const results: BatchResult[] = [];
  for (let bi = 0; bi < batches.length; bi++) {
    const batch = batches[bi];
    const totalToken = batch.reduce((a, o) => a + o.tokens, 0n);
    const totalNight = batch.reduce((a, o) => a + o.night, 0n);
    emit("exchange", `batch ${bi + 1}/${batches.length}: ${batch.length} buyers, totalToken=${totalToken}, totalNight=${totalNight}`);

    // Pre-flight: sale must be open + have room.
    const before = await readOnChainCampaign(providers, contractAddress);
    if (!before) throw new Error("could not read on-chain campaign");
    if (before.status !== 0) throw new Error(`exchange: sale status is ${before.status} (not open)`);
    if (before.tokensSold + totalToken > before.targetTokens) {
      throw new Error(
        `exchange: would oversell (sold ${before.tokensSold} + ${totalToken} > target ${before.targetTokens})`,
      );
    }

    const blockHash = await exchangeOneBatch(providers, master, contractAddress, TOKENX_COLOR, totalToken, totalNight, batch, opts);

    // Verify on-chain advance for this batch.
    const wantSold = before.tokensSold + totalToken;
    const applied = await waitForApply(providers, contractAddress, wantSold);
    emit("exchange", `batch ${bi + 1} APPLIED: tokensSold ${before.tokensSold}→${applied.tokensSold}, exchangeCount=${applied.exchangeCount}`, {
      blockHash,
    });

    // Settle: delete durable DB offers (CASCADE clears their nullifiers); mark in-memory SIM exchanged.
    for (const o of batch) {
      if ((o as any).dbId) await deleteOffer.run({ id: (o as any).dbId }, getDb()).catch(() => {});
      else o.status = "exchanged";
    }
    const rec: ExchangeRecord = {
      id: store.nextExchangeId(),
      buyers: batch.map((o) => o.walletId),
      totalToken,
      totalNight,
      blockHash,
      at: new Date().toISOString(),
    };
    store.exchanges.push(rec);
    store.campaign = applied;
    results.push({ buyers: rec.buyers, totalToken, totalNight, blockHash });
  }

  return results;
}

/**
 * Build + prove + submit ONE exchange tx for a batch. This is the verbatim
 * guaranteed-only construction (transcript folded into the GUARANTEED offer with
 * the buyer legs), with the intermediary gate satisfied by building the
 * CompiledContract + private state with the REAL intermediary secret.
 */
async function exchangeOneBatch(
  providers: any,
  master: WalletRecord,
  contractAddress: string,
  TOKENX_COLOR: RawTokenType,
  totalToken: bigint,
  totalNight: bigint,
  batch: { walletId: string; tokens: bigint; night: bigint }[],
  opts?: { overrideIntermediarySecret?: Uint8Array },
): Promise<string> {
  if (!store.secrets) throw new Error("exchange: no deploy secrets on store (redeploy first)");

  // ── Build the exchange() call GUARANTEED-ONLY (transcript in seg 0) ──
  // The private state MUST carry the real secrets so `intermediary_secret()`
  // returns the secret whose persistentHash([authSalt, secret]) == intermediaryAuth
  // (the pre-90% gate). The master is the intermediary in this test.
  // TEST-ONLY: opts.overrideIntermediarySecret swaps in a WRONG secret to prove the
  // gate rejects it (Spike A negative). Unset in normal operation.
  const intSecret = opts?.overrideIntermediarySecret ?? store.secrets.intermediarySecret;
  providers.privateStateProvider.setContractAddress(contractAddress);
  await providers.privateStateProvider.set(PRIVATE_STATE_ID, {
    intermediarySecret: intSecret,
    ownerSecret: store.secrets.ownerSecret,
  });

  const compiledContract = getCompiledContract(
    createWitnesses(intSecret, store.secrets.ownerSecret),
  );
  const exchangeData: any = await createUnprovenCallTx(providers, {
    compiledContract,
    circuitId: "exchange",
    contractAddress,
    privateStateId: PRIVATE_STATE_ID,
    args: [totalToken, totalNight],
  } as any);

  const builtTx: any = exchangeData.private.unprovenTx;
  const partitioned: any[] = exchangeData.public.partitionedTranscript ?? [];
  const exchangeTranscript = partitioned[0] ?? partitioned[1];
  if (!exchangeTranscript) throw new Error("exchange produced no transcript");

  // Look up the ledger ContractOperation for `exchange`.
  const onChainState = await providers.publicDataProvider.queryContractState(contractAddress);
  if (!onChainState) throw new Error("could not query contract state for op lookup");
  const ledgerContractState = LedgerContractState.deserialize(onChainState.serialize());
  const exchangeOp = ledgerContractState.operation("exchange");
  if (!exchangeOp) throw new Error("exchange operation not found on contract state");

  // Re-build the call with the transcript in the GUARANTEED slot (the load-bearing move).
  const callTtl = new Date(Date.now() + 60 * 60_000);
  const exchangeProto = new ContractCallPrototype(
    contractAddress,
    "exchange",
    exchangeOp,
    exchangeTranscript, // guaranteed_public_transcript
    undefined, // fallible_public_transcript
    exchangeData.private.privateTranscriptOutputs,
    exchangeData.private.input,
    exchangeData.private.output,
    communicationCommitmentRandomness(),
    "exchange",
  );
  const exchangeGuaranteedOffer: UnprovenOffer | undefined = builtTx.guaranteedOffer;
  const exchangeIntent = Intent.new(callTtl).addCall(exchangeProto);
  const exchangeUnproven: any = Transaction.fromParts(
    networkUrls.id, // NOT hardcoded "undeployed" — the batcher rejects a tx whose network id != its own (Preview)
    exchangeGuaranteedOffer,
    undefined,
    exchangeIntent,
  );

  // ── Buyer legs (dual-mode) ──────────────────────────────────────────────────
  // SIM offers (operator-owned wallets): build NIGHT-input + self-TOKENX-output legs
  // UNPROVEN and fold them into the exchange call's GUARANTEED offer — they're proved
  // together with the call below. POSTed real-buyer offers (o.provenTx) carry their OWN
  // proof (the buyer proved their own spend client-side); they merge AFTER proving.
  // Buyers pay in shielded USDMx (minted by the tokenswap contract), not NIGHT.
  const USDMX_COLOR = tokenXColor(store.tokenswapAddress);
  const postedProvenTxs: Uint8Array[] = [];
  for (const o of batch) {
    if (o.provenTx) {
      postedProvenTxs.push(o.provenTx);
      continue;
    }
    const rec = store.walletById(o.walletId);
    if (!rec) throw new Error(`unknown wallet ${o.walletId}`);
    const w = rec.handle.result.wallet;
    await waitForShieldedSync(w);
    // Buyer USDMx input: spend the exact price·tokens coin.
    const { localState, coin } = await findExactCoin(w, USDMX_COLOR, o.night);
    const [, payInput] = localState.spend(rec.handle.result.zswapSecretKeys, coin, SEGMENT);
    const payInputOffer: UnprovenOffer = ZswapOffer.fromInput(payInput, USDMX_COLOR, o.night);
    // Buyer TOKENX output: self-addressed coin worth their tokens, in segment 0.
    const wantCoin = createShieldedCoinInfo(TOKENX_COLOR, o.tokens);
    const tokenOutput = ZswapOutput.new(
      wantCoin,
      SEGMENT,
      rec.handle.coinPublicKey,
      rec.handle.encryptionPublicKey,
    );
    const tokenOutputOffer: UnprovenOffer = ZswapOffer.fromOutput(tokenOutput, TOKENX_COLOR, o.tokens);
    const buyerLegs: UnprovenOffer = payInputOffer.merge(tokenOutputOffer);
    exchangeUnproven.guaranteedOffer = exchangeUnproven.guaranteedOffer
      ? exchangeUnproven.guaranteedOffer.merge(buyerLegs)
      : buyerLegs;
  }

  // ── Prove the exchange call (+ any SIM legs), then MERGE the POSTed proven offers ──
  emit("exchange", "proving combined exchange tx…");
  let merged: any = await providers.proofProvider.proveTx(exchangeUnproven);
  for (const raw of postedProvenTxs) merged = merged.merge(deserializeProvenBuyerOffer(raw));
  if (postedProvenTxs.length) {
    emit("exchange", `merged ${postedProvenTxs.length} POSTed proven buyer offer(s) into the exchange`);
  }

  // ── Pre-flight: NIGHT and TOKENX must BOTH net to 0 in segment 0 (H1) ──
  // Checked on the MERGED tx so it covers both SIM legs and POSTed proven offers.
  const seg = checkImbalances(merged, SEGMENT, USDMX_COLOR, TOKENX_COLOR);
  emit("exchange", `imbalances(seg 0): USDMx=${seg.a}, TOKENX=${seg.b}`);
  if (seg.a !== 0n) throw new Error(`USDMx does not net to 0 in segment 0 (got ${seg.a})`);
  if (seg.b !== 0n) throw new Error(`TOKENX does not net to 0 in segment 0 (got ${seg.b})`);

  // ── Forward to the balancing batcher (it pays DUST + submits) ──
  emit("exchange", "combined tx proven; forwarding to the balancing batcher (DUST + submit)…");
  const blockHash = await submitViaBalancer(merged);
  emit("exchange", `EXCHANGE SUBMITTED via balancer: ${blockHash}`, { blockHash });
  return blockHash;
}

/** Deserialize a proven, "unbound" buyer offer from POSTed bytes (the markers the
 *  balancing adapter uses for an unbound, proven tx). */
export function deserializeProvenBuyerOffer(raw: Uint8Array): any {
  return (Transaction as any).deserialize("signature", "proof", "pre-binding", raw);
}

/**
 * Auto-batch trigger (lifecycle step D) — the documented replacement for the manual
 * "Start 90% flow" button. The operator ACCUMULATES pending exchange offers (simulated
 * buyers today; POSTed ZSwaps under the real flow). Once the accumulated pending would
 * carry the sale to >= threshold90 (~90% of target), this executes them as a batched
 * series automatically. Fires EXACTLY ONCE per deploy (store.autoBatchFired); a no-op
 * for gate-free sales (threshold90 0, where buyers self-serve from block one) and once
 * the sale is already in the post-90% self-serve phase or locked. Returns the batches
 * it ran, or null when the threshold isn't met yet (or no batch is needed).
 *
 * The trigger lives HERE, not in the sync-node STM, because the pending accumulation is
 * the operator's own state — the node only sees on-chain state, so it can't see pending
 * offers. (The node's FUTURE block presumes a DA/DB-backed pending set the node could
 * read; that DA layer is out of scope.) The manual /api/exchange stays as an override.
 */
export async function autoBatchIfReady(): Promise<BatchResult[] | null> {
  const providers = await getMasterProviders();
  const campaign = await readOnChainCampaign(providers, store.contractAddress);
  if (!campaign || campaign.status !== 0) return null; // contract gone / not open
  if (campaign.threshold90 <= 0n) return null; // gate-free sale — buyers self-serve from block one
  if (campaign.tokensSold >= campaign.threshold90) return null; // already past 90% (self-serve phase)

  // Sum in-memory (SIM + any provenTx) + durable POSTed (node DB) pending toward the 90% band.
  const pendingList = [...store.pendingOffers("exchange"), ...(await fetchDbPending(store.contractAddress))];
  const accumulated = pendingList.length;
  const pendingTokens = pendingList.reduce((a, o) => a + o.tokens, 0n);
  if (campaign.tokensSold + pendingTokens < campaign.threshold90) return null; // < 90% accumulated yet

  // Durable fire-once guard: atomic INSERT into batch_state. An empty result means another trigger
  // already started it — survives an operator restart (replaces the in-memory store.autoBatchFired).
  const marked = await markBatchStarted.run({ contract_address: store.contractAddress }, getDb());
  if (!marked.length) return null;
  store.autoBatchFired = true; // keep the in-memory flag for /api/status display

  emit(
    "exchange",
    `auto-batch (90%): ${accumulated} accumulated offer(s) = ${pendingTokens} TOKENX + ${campaign.tokensSold} sold ` +
      `>= threshold90 ${campaign.threshold90} — executing the batch series (no manual button)`,
  );
  try {
    return await exchangeAll();
  } catch (e) {
    await deleteBatchState.run({ contract_address: store.contractAddress }, getDb()).catch(() => {}); // allow retry
    store.autoBatchFired = false; // failed — let the next accumulation retry
    throw e;
  }
}

/** imbalances for two colors in a segment (mirrors gate.ts checkSeg). */
export function checkImbalances(
  unprovenTx: any,
  segment: number,
  colorA: RawTokenType,
  colorB: RawTokenType,
): { a: bigint; b: bigint } {
  const m: Map<any, bigint> = unprovenTx.imbalances(segment);
  let a = 0n;
  let b = 0n;
  for (const [tt, v] of m) {
    const raw = (tt as any).raw ?? (tt as any).tag ?? String(tt);
    if (raw === colorA) a += v;
    if (raw === colorB) b += v;
  }
  return { a, b };
}

/** Poll until tokensSold reaches `want` (or timeout). */
async function waitForApply(providers: any, contractAddress: string, want: bigint) {
  const start = Date.now();
  let applied = await readOnChainCampaign(providers, contractAddress);
  while (Date.now() - start < VERIFY_TIMEOUT_MS) {
    applied = await readOnChainCampaign(providers, contractAddress);
    if (applied && applied.tokensSold >= want) return applied;
    await sleep(3_000);
  }
  throw new Error(`exchange did NOT apply: tokensSold=${applied?.tokensSold ?? "null"} < ${want}`);
}
