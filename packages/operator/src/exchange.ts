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
  PRIVATE_STATE_ID,
  SEGMENT,
  NIGHT_COLOR,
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
import { deserializeProvenBuyerOffer } from "@midnight-preorder/engine/core";

const VERIFY_TIMEOUT_MS = 180_000;

// The sync node owns the durable POSTed-offer table (DA ingestion). The operator reads
// pending offers from it (GET /api/offers/pending) and settles them after a batch lands
// (POST /api/offers/settle). Same env var the validator uses for the node liveness API.
const NODE_BASE = process.env["NODE_LIVENESS_BASE"] ?? process.env["SYNC_URL"] ?? "http://127.0.0.1:9999";

interface PostedPending {
  id: string;
  tokens: bigint;
  night: bigint;
  provenTx: Uint8Array;
  buyerAddress?: string;
}

/** Fetch the node's durable pending POSTed offers for a contract (proven buyer offers the
 *  frontend submitted). Returns [] if the node is unreachable so SIM-only flows still work. */
async function fetchPostedPending(contractAddress: string): Promise<PostedPending[]> {
  try {
    const res = await fetch(
      `${NODE_BASE}/api/offers/pending?contract=${encodeURIComponent(contractAddress)}`,
      { signal: AbortSignal.timeout(5_000) },
    );
    if (!res.ok) {
      emit("exchange", `node /api/offers/pending → ${res.status}; proceeding with SIM offers only`);
      return [];
    }
    const rows: any[] = await res.json();
    return rows.map((r) => ({
      id: String(r.id),
      tokens: BigInt(r.tokens),
      night: BigInt(r.night),
      provenTx: new Uint8Array(Buffer.from(String(r.provenTx), "hex")),
      buyerAddress: r.buyerAddress ?? undefined,
    }));
  } catch (e) {
    emit("exchange", `could not reach node for posted offers (${e instanceof Error ? e.message : e}); SIM offers only`);
    return [];
  }
}

/** Settle (delete) POSTed offers on the node after their batch lands on-chain. Best-effort:
 *  if it fails, the offers are reaped anyway once their input nullifier is observed spent. */
async function settlePostedOffers(ids: string[]): Promise<void> {
  if (!ids.length) return;
  try {
    const res = await fetch(`${NODE_BASE}/api/offers/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    if (!res.ok) emit("exchange", `node /api/offers/settle → ${res.status} (offers reap on spend regardless)`);
  } catch (e) {
    emit("exchange", `could not settle posted offers on node (${e instanceof Error ? e.message : e}); they reap on spend`);
  }
}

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

  // Pending = operator-simulated offers (still in RAM) ∪ durable POSTed offers (node table).
  // A walletIds filter targets specific SIM wallets (manual /api/exchange), so skip posted then.
  let simPending = store.pendingOffers("exchange");
  let postedPending: PostedPending[] = [];
  if (walletIds && walletIds.length) {
    const set = new Set(walletIds);
    simPending = simPending.filter((o) => set.has(o.walletId));
  } else {
    postedPending = await fetchPostedPending(contractAddress);
  }
  // SIM items stay as live store OfferRecord refs (so status updates persist); POSTed items
  // are plain objects carrying the proven bytes + the node offer id to settle after landing.
  const pending: Array<{ walletId: string; tokens: bigint; night: bigint; provenTx?: Uint8Array; nodeOfferId?: string; status?: string }> = [
    ...simPending,
    ...postedPending.map((p) => ({ walletId: `posted-${p.id}`, tokens: p.tokens, night: p.night, provenTx: p.provenTx, nodeOfferId: p.id })),
  ];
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

    // Mark SIM offers exchanged in the store; settle (delete) POSTed offers on the node.
    const settledNodeIds: string[] = [];
    for (const o of batch) {
      if (o.nodeOfferId) settledNodeIds.push(o.nodeOfferId);
      else o.status = "exchanged";
    }
    await settlePostedOffers(settledNodeIds);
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
  batch: { walletId: string; tokens: bigint; night: bigint; provenTx?: Uint8Array; nodeOfferId?: string }[],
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
    "undeployed",
    exchangeGuaranteedOffer,
    undefined,
    exchangeIntent,
  );

  // ── Buyer legs (dual-mode) ──────────────────────────────────────────────────
  // SIM offers (operator-owned wallets): build NIGHT-input + self-TOKENX-output legs
  // UNPROVEN and fold them into the exchange call's GUARANTEED offer — they're proved
  // together with the call below. POSTed real-buyer offers (o.provenTx) carry their OWN
  // proof (the buyer proved their own spend client-side); they merge AFTER proving.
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
    // Buyer NIGHT input: spend the exact price·tokens coin.
    const { localState, coin } = await findExactCoin(w, NIGHT_COLOR, o.night);
    const [, nightInput] = localState.spend(rec.handle.result.zswapSecretKeys, coin, SEGMENT);
    const nightInputOffer: UnprovenOffer = ZswapOffer.fromInput(nightInput, NIGHT_COLOR, o.night);
    // Buyer TOKENX output: self-addressed coin worth their tokens, in segment 0.
    const wantCoin = createShieldedCoinInfo(TOKENX_COLOR, o.tokens);
    const tokenOutput = ZswapOutput.new(
      wantCoin,
      SEGMENT,
      rec.handle.coinPublicKey,
      rec.handle.encryptionPublicKey,
    );
    const tokenOutputOffer: UnprovenOffer = ZswapOffer.fromOutput(tokenOutput, TOKENX_COLOR, o.tokens);
    const buyerLegs: UnprovenOffer = nightInputOffer.merge(tokenOutputOffer);
    exchangeUnproven.guaranteedOffer = exchangeUnproven.guaranteedOffer
      ? exchangeUnproven.guaranteedOffer.merge(buyerLegs)
      : buyerLegs;
  }

  // ── Prove the exchange call (+ any SIM legs), BIND it, then MERGE the POSTed bound offers ──
  // Buyer offers are BOUND ("binding") — Lace makeIntent + our builders bind before
  // serializing — and merge requires both sides at the same binding stage. So bind the
  // proven exchange (with any SIM legs folded in), then merge binding⊕binding (merge sums
  // the binding randomness, staying validly bound).
  emit("exchange", "proving combined exchange tx…");
  const provenExchange: any = await providers.proofProvider.proveTx(exchangeUnproven);
  let merged: any = provenExchange.bind();
  for (const raw of postedProvenTxs) merged = merged.merge(deserializeProvenBuyerOffer(raw));
  if (postedProvenTxs.length) {
    emit("exchange", `merged ${postedProvenTxs.length} POSTed bound buyer offer(s) into the exchange`);
  }

  // ── Pre-flight: NIGHT and TOKENX must BOTH net to 0 in segment 0 (H1) ──
  // Checked on the MERGED tx so it covers both SIM legs and POSTed proven offers.
  const seg = checkImbalances(merged, SEGMENT, NIGHT_COLOR, TOKENX_COLOR);
  emit("exchange", `imbalances(seg 0): NIGHT=${seg.a}, TOKENX=${seg.b}`);
  if (seg.a !== 0n) throw new Error(`NIGHT does not net to 0 in segment 0 (got ${seg.a})`);
  if (seg.b !== 0n) throw new Error(`TOKENX does not net to 0 in segment 0 (got ${seg.b})`);

  // ── Forward to the balancing batcher (it pays DUST + submits the now-bound tx) ──
  emit("exchange", "combined tx proven + bound; forwarding to the balancing batcher (DUST + submit)…");
  const blockHash = await submitViaBalancer(merged, { txStage: "finalized" });
  emit("exchange", `EXCHANGE SUBMITTED via balancer: ${blockHash}`, { blockHash });
  return blockHash;
}

// deserializeProvenBuyerOffer moved to @midnight-preorder/engine/core (shared with the
// sync-node DA ingestion); re-exported here so existing importers (real-buyer.ts, the
// spike, and this file's own merge below) keep working unchanged.
export { deserializeProvenBuyerOffer };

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
  if (store.autoBatchFired) return null;
  const providers = await getMasterProviders();
  const campaign = await readOnChainCampaign(providers, store.contractAddress);
  if (!campaign || campaign.status !== 0) return null; // contract gone / not open
  if (campaign.threshold90 <= 0n) return null; // gate-free sale — buyers self-serve from block one
  if (campaign.tokensSold >= campaign.threshold90) return null; // already past 90% (self-serve phase)

  // Accumulation now spans BOTH the operator's SIM offers (RAM) and the durable POSTed
  // offers in the node table — the node-owned DA layer the FUTURE-block comment described.
  const simPending = store.pendingOffers("exchange");
  const postedPending = await fetchPostedPending(store.contractAddress);
  const pendingTokens =
    simPending.reduce((a, o) => a + o.tokens, 0n) + postedPending.reduce((a, o) => a + o.tokens, 0n);
  const pendingCount = simPending.length + postedPending.length;
  if (campaign.tokensSold + pendingTokens < campaign.threshold90) return null; // < 90% accumulated yet

  store.autoBatchFired = true;
  emit(
    "exchange",
    `auto-batch (90%): ${pendingCount} accumulated offer(s) = ${pendingTokens} TOKENX + ${campaign.tokensSold} sold ` +
      `>= threshold90 ${campaign.threshold90} — executing the batch series (no manual button)`,
  );
  try {
    return await exchangeAll();
  } catch (e) {
    store.autoBatchFired = false; // failed — let the next accumulation retry
    throw e;
  }
}

/**
 * Start the 90% settlement for a contract — the operator's "start" command, called by the
 * sync node when committed ZSwaps cross the [90%, 100%] band (after the node durably marks
 * the batch started in `batch_state`). Re-validates against on-chain state + the durable
 * offer table as a guard: sale open, gated (threshold90 > 0), and
 * `threshold90 <= sold+committed <= target`. Runs the settlement series (exchangeAll) on
 * success; returns `{ok:false, reason}` on a band/state mismatch so the caller can reject.
 * The node owns the fire-once guard (DB `batch_state`); the manual /api/exchange remains an
 * override; the SIM/test path still uses `autoBatchIfReady` above.
 */
export async function startSettlement(
  contractAddress?: string,
): Promise<{ ok: true; batches: BatchResult[] } | { ok: false; reason: string }> {
  if (contractAddress && contractAddress !== store.contractAddress) {
    return { ok: false, reason: `operator tracks ${store.contractAddress || "(none)"}, not ${contractAddress}` };
  }
  const providers = await getMasterProviders();
  const campaign = await readOnChainCampaign(providers, store.contractAddress);
  if (!campaign) return { ok: false, reason: "could not read on-chain campaign" };
  if (campaign.status !== 0) return { ok: false, reason: `sale not open (status ${campaign.status})` };
  if (campaign.threshold90 <= 0n) return { ok: false, reason: "gate-free sale — no 90% batch" };

  const simPending = store.pendingOffers("exchange");
  const postedPending = await fetchPostedPending(store.contractAddress);
  const committed =
    simPending.reduce((a, o) => a + o.tokens, 0n) + postedPending.reduce((a, o) => a + o.tokens, 0n);
  const total = campaign.tokensSold + committed; // sold + committed, toward target
  if (total < campaign.threshold90) {
    return { ok: false, reason: `below 90%: sold+committed ${total} < threshold90 ${campaign.threshold90}` };
  }
  if (total > campaign.targetTokens) {
    return { ok: false, reason: `over 100%: sold+committed ${total} > target ${campaign.targetTokens}` };
  }

  emit(
    "exchange",
    `start settlement: ${simPending.length + postedPending.length} committed offer(s) = ${committed} TOKENX + ${campaign.tokensSold} sold ` +
      `(threshold90 ${campaign.threshold90}, target ${campaign.targetTokens}) — executing the batch series`,
  );
  const batches = await exchangeAll();
  return { ok: true, batches };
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
