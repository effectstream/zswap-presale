/**
 * settle.ts — the generalized atomic batch settlement.
 *
 * This is gate.ts's [5/8]–[8/8] generalized to N buyers: ONE settle(totalToken,
 * totalNight) call merged with MANY buyer legs (each = NIGHT input + self-addressed
 * TICKET output), all folded into the single GUARANTEED offer (segment 0). The
 * guaranteed-only construction is copied EXACTLY from gate.ts — it is the
 * load-bearing fix (effects keyed at logical segment 0, co-located with buyer legs).
 *
 * Buyers per tx are capped at BATCH_LIMIT (≤16); N buyers ⇒ ceil(N/16) settle txs,
 * each its own block, each advancing ticketsMinted / settlements.
 */

import { store, type WalletRecord, type SettlementRecord } from "./store.ts";
import { emit } from "./events.ts";
import { getCompiledContract } from "./contract.ts";
import {
  BATCH_LIMIT,
  PRIVATE_STATE_ID,
  SEGMENT,
  NIGHT_COLOR,
  ticketColor,
  createShieldedCoinInfo,
  findExactCoin,
  readOnChainCampaign,
  submitToNode,
  waitForDust,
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
 * Settle every pending settle-offer (optionally restricted to `walletIds`) in
 * batches of ≤16. Returns one BatchResult per submitted block.
 */
export async function settleAll(walletIds?: string[]): Promise<BatchResult[]> {
  const master = await getMaster();
  const providers = await getMasterProviders();
  const contractAddress = store.contractAddress;
  const TICKET_COLOR: RawTokenType = ticketColor(contractAddress);

  // Select pending settle-offers.
  let pending = store.pendingOffers("settle");
  if (walletIds && walletIds.length) {
    const set = new Set(walletIds);
    pending = pending.filter((o) => set.has(o.walletId));
  }
  if (!pending.length) throw new Error("no pending settle offers to settle");

  const batches = chunk(pending, BATCH_LIMIT);
  emit("settle", `settling ${pending.length} offer(s) in ${batches.length} batch(es) of <=${BATCH_LIMIT}`);

  const results: BatchResult[] = [];
  for (let bi = 0; bi < batches.length; bi++) {
    const batch = batches[bi];
    const totalToken = batch.reduce((a, o) => a + o.tickets, 0n);
    const totalNight = batch.reduce((a, o) => a + o.night, 0n);
    emit("settle", `batch ${bi + 1}/${batches.length}: ${batch.length} buyers, totalToken=${totalToken}, totalNight=${totalNight}`);

    // Pre-flight: campaign must be open + have room.
    const before = await readOnChainCampaign(providers, contractAddress);
    if (!before) throw new Error("could not read on-chain campaign");
    if (before.status !== 0) throw new Error(`settle: campaign status is ${before.status} (not open)`);
    if (before.ticketsMinted + totalToken > before.targetTickets) {
      throw new Error(
        `settle: would oversell (minted ${before.ticketsMinted} + ${totalToken} > target ${before.targetTickets})`,
      );
    }

    const blockHash = await settleOneBatch(providers, master, contractAddress, TICKET_COLOR, totalToken, totalNight, batch);

    // Verify on-chain advance for this batch.
    const wantTickets = before.ticketsMinted + totalToken;
    const applied = await waitForApply(providers, contractAddress, wantTickets);
    emit("settle", `batch ${bi + 1} APPLIED: ticketsMinted ${before.ticketsMinted}→${applied.ticketsMinted}, settlements=${applied.settlements}`, {
      blockHash,
    });

    // Mark offers settled, record settlement.
    for (const o of batch) o.status = "settled";
    const rec: SettlementRecord = {
      id: store.nextSettlementId(),
      buyers: batch.map((o) => o.walletId),
      totalToken,
      totalNight,
      blockHash,
      at: new Date().toISOString(),
    };
    store.settlements.push(rec);
    store.campaign = applied;
    results.push({ buyers: rec.buyers, totalToken, totalNight, blockHash });
  }

  return results;
}

/**
 * Build + prove + submit ONE settle tx for a batch. This is the verbatim gate.ts
 * guaranteed-only construction, with the buyer-leg fold generalized to the whole
 * batch.
 */
async function settleOneBatch(
  providers: any,
  master: WalletRecord,
  contractAddress: string,
  TICKET_COLOR: RawTokenType,
  totalToken: bigint,
  totalNight: bigint,
  batch: { walletId: string; tickets: bigint; night: bigint }[],
): Promise<string> {
  // ── Build the owner settle() call GUARANTEED-ONLY (transcript in seg 0) ──
  providers.privateStateProvider.setContractAddress(contractAddress);
  await providers.privateStateProvider.set(PRIVATE_STATE_ID, {});

  const compiledContract = getCompiledContract();
  const settleData: any = await createUnprovenCallTx(providers, {
    compiledContract,
    circuitId: "settle",
    contractAddress,
    privateStateId: PRIVATE_STATE_ID,
    args: [totalToken, totalNight],
  } as any);

  const builtTx: any = settleData.private.unprovenTx;
  const partitioned: any[] = settleData.public.partitionedTranscript ?? [];
  const settleTranscript = partitioned[0] ?? partitioned[1];
  if (!settleTranscript) throw new Error("settle produced no transcript");

  // Look up the ledger ContractOperation for `settle`.
  const onChainState = await providers.publicDataProvider.queryContractState(contractAddress);
  if (!onChainState) throw new Error("could not query contract state for op lookup");
  const ledgerContractState = LedgerContractState.deserialize(onChainState.serialize());
  const settleOp = ledgerContractState.operation("settle");
  if (!settleOp) throw new Error("settle operation not found on contract state");

  // Re-build the call with the transcript in the GUARANTEED slot (the load-bearing move).
  const callTtl = new Date(Date.now() + 60 * 60_000);
  const settleProto = new ContractCallPrototype(
    contractAddress,
    "settle",
    settleOp,
    settleTranscript, // guaranteed_public_transcript
    undefined, // fallible_public_transcript
    settleData.private.privateTranscriptOutputs,
    settleData.private.input,
    settleData.private.output,
    communicationCommitmentRandomness(),
    "settle",
  );
  const settleGuaranteedOffer: UnprovenOffer | undefined = builtTx.guaranteedOffer;
  const settleIntent = Intent.new(callTtl).addCall(settleProto);
  const settleUnproven: any = Transaction.fromParts(
    "undeployed",
    settleGuaranteedOffer,
    undefined,
    settleIntent,
  );

  // ── Build EACH buyer's legs and FOLD into the GUARANTEED offer (seg 0) ──
  for (const o of batch) {
    const rec = store.walletById(o.walletId);
    if (!rec) throw new Error(`unknown wallet ${o.walletId}`);
    const w = rec.handle.result.wallet;
    await waitForShieldedSync(w);
    // Buyer NIGHT input: spend the exact price·tickets coin.
    const { localState, coin } = await findExactCoin(w, NIGHT_COLOR, o.night);
    const [, nightInput] = localState.spend(rec.handle.result.zswapSecretKeys, coin, SEGMENT);
    const nightInputOffer: UnprovenOffer = ZswapOffer.fromInput(nightInput, NIGHT_COLOR, o.night);
    // Buyer TICKET output: self-addressed coin worth their tickets, in segment 0.
    const wantCoin = createShieldedCoinInfo(TICKET_COLOR, o.tickets);
    const ticketOutput = ZswapOutput.new(
      wantCoin,
      SEGMENT,
      rec.handle.coinPublicKey,
      rec.handle.encryptionPublicKey,
    );
    const ticketOutputOffer: UnprovenOffer = ZswapOffer.fromOutput(ticketOutput, TICKET_COLOR, o.tickets);
    const buyerLegs: UnprovenOffer = nightInputOffer.merge(ticketOutputOffer);
    settleUnproven.guaranteedOffer = settleUnproven.guaranteedOffer
      ? settleUnproven.guaranteedOffer.merge(buyerLegs)
      : buyerLegs;
  }

  // ── Pre-flight: NIGHT and TICKET must BOTH net to 0 in segment 0 (H1) ──
  const seg = checkImbalances(settleUnproven, SEGMENT, NIGHT_COLOR, TICKET_COLOR);
  emit("settle", `imbalances(seg 0): NIGHT=${seg.a}, TICKET=${seg.b}`);
  if (seg.a !== 0n) throw new Error(`NIGHT does not net to 0 in segment 0 (got ${seg.a})`);
  if (seg.b !== 0n) throw new Error(`TICKET does not net to 0 in segment 0 (got ${seg.b})`);

  // ── Prove, balance (DUST only), sign, finalize, submit via raw node ──
  emit("settle", "proving combined settlement tx…");
  const merged = await providers.proofProvider.proveTx(settleUnproven);
  emit("settle", "combined tx proven; balancing (DUST only) + submitting…");

  await waitForDust(master.handle.result.wallet);

  const settleTtl = new Date(Date.now() + 10 * 60_000);
  const bound = merged.bind();
  const recipe = await (master.handle.result.wallet as any).balanceFinalizedTransaction(
    bound,
    { shieldedSecretKeys: master.handle.result.zswapSecretKeys, dustSecretKey: master.handle.result.dustSecretKey },
    { ttl: settleTtl, tokenKindsToBalance: ["dust"] },
  );
  const signedRecipe = await (master.handle.result.wallet as any).signRecipe(recipe, (payload: Uint8Array) =>
    master.handle.result.unshieldedKeystore.signData(payload),
  );
  const finalized = await (master.handle.result.wallet as any).finalizeRecipe(signedRecipe);
  const blockHash = await submitToNode(finalized);
  emit("settle", `SETTLEMENT IN BLOCK ${blockHash}`, { blockHash });
  return blockHash;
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

/** Poll until ticketsMinted reaches `want` (or timeout). */
async function waitForApply(providers: any, contractAddress: string, want: bigint) {
  const start = Date.now();
  let applied = await readOnChainCampaign(providers, contractAddress);
  while (Date.now() - start < VERIFY_TIMEOUT_MS) {
    applied = await readOnChainCampaign(providers, contractAddress);
    if (applied && applied.ticketsMinted >= want) return applied;
    await sleep(3_000);
  }
  throw new Error(`settlement did NOT apply: ticketsMinted=${applied?.ticketsMinted ?? "null"} < ${want}`);
}
