/**
 * redeem.ts — phase-2 redemption (ticket → token, 1:1), only once the campaign
 * is COMPLETE. Exact mirror of settle.ts:
 *   - the `redeem(totalTicket)` call is built GUARANTEED-ONLY the same way
 *   - each buyer leg = TICKET input (localState.spend on their ticket coin)
 *     + self-addressed TOKEN output (createShieldedCoinInfo(TOKEN_COLOR, tickets))
 *   - all legs folded into the ONE guaranteed offer; ticket & token both net to 0
 *     in segment 0; batches of ≤16.
 */

import { store, type WalletRecord, type RedemptionRecord } from "./store.ts";
import { emit } from "./events.ts";
import { getCompiledContract } from "./contract.ts";
import { checkImbalances } from "./settle.ts";
import {
  BATCH_LIMIT,
  PRIVATE_STATE_ID,
  SEGMENT,
  ticketColor,
  tokenColor,
  createShieldedCoinInfo,
  findExactCoin,
  readOnChainCampaign,
  submitToNode,
  waitForDust,
  waitForShieldedSync,
  sleep,
  ZswapOutput,
  ZswapOffer,
  ContractCallPrototype,
  LedgerContractState,
  Intent,
  Transaction,
  communicationCommitmentRandomness,
  createUnprovenCallTx,
  readShieldedBalance,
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

export interface RedeemBatchResult {
  buyers: string[];
  totalTicket: bigint;
  blockHash: string;
}

/**
 * Redeem holders' tickets → tokens. `walletIds` restricts to those buyers;
 * otherwise every buyer that currently holds tickets on-chain is redeemed.
 * Batches of ≤16, one block each.
 */
export async function redeemAll(walletIds?: string[]): Promise<RedeemBatchResult[]> {
  const master = await getMaster();
  const providers = await getMasterProviders();
  const contractAddress = store.contractAddress;
  const TICKET_COLOR: RawTokenType = ticketColor(contractAddress);
  const TOKEN_COLOR: RawTokenType = tokenColor(contractAddress);

  const before = await readOnChainCampaign(providers, contractAddress);
  if (!before) throw new Error("could not read on-chain campaign");
  if (before.status !== 1) throw new Error(`redeem: campaign status is ${before.status} (not complete)`);

  // Determine holders: buyers whose on-chain ticket balance > 0.
  let candidates = store.buyers();
  if (walletIds && walletIds.length) {
    const set = new Set(walletIds);
    candidates = candidates.filter((w) => set.has(w.id));
  }

  // Build the per-buyer redeem spec from their CURRENT on-chain ticket balance.
  const specs: { walletId: string; tickets: bigint }[] = [];
  for (const rec of candidates) {
    await waitForShieldedSync(rec.handle.result.wallet);
    const bal = await readTicketBalance(rec, TICKET_COLOR);
    if (bal > 0n) {
      specs.push({ walletId: rec.id, tickets: bal });
      emit("redeem", `holder ${rec.id} has ${bal} ticket(s)`, { walletId: rec.id });
    }
  }
  if (!specs.length) throw new Error("no ticket holders to redeem");

  const batches = chunk(specs, BATCH_LIMIT);
  emit("redeem", `redeeming ${specs.length} holder(s) in ${batches.length} batch(es) of <=${BATCH_LIMIT}`);

  const results: RedeemBatchResult[] = [];
  for (let bi = 0; bi < batches.length; bi++) {
    const batch = batches[bi];
    const totalTicket = batch.reduce((a, s) => a + s.tickets, 0n);
    emit("redeem", `batch ${bi + 1}/${batches.length}: ${batch.length} holders, totalTicket=${totalTicket}`);

    const pre = await readOnChainCampaign(providers, contractAddress);
    if (!pre) throw new Error("could not read on-chain campaign");

    const blockHash = await redeemOneBatch(
      providers,
      master,
      contractAddress,
      TICKET_COLOR,
      TOKEN_COLOR,
      totalTicket,
      batch,
    );

    const wantRedeemed = pre.ticketsRedeemed + totalTicket;
    const applied = await waitForApply(providers, contractAddress, wantRedeemed);
    emit("redeem", `batch ${bi + 1} APPLIED: ticketsRedeemed ${pre.ticketsRedeemed}→${applied.ticketsRedeemed}`, {
      blockHash,
    });

    // Record redemption offers (synthetic) + the redemption record.
    for (const s of batch) {
      const oid = store.nextOfferId();
      store.offers.set(oid, {
        id: oid,
        walletId: s.walletId,
        tickets: s.tickets,
        night: 0n,
        kind: "redeem",
        status: "redeemed",
      });
    }
    const rec: RedemptionRecord = {
      id: store.nextRedemptionId(),
      buyers: batch.map((s) => s.walletId),
      totalTicket,
      blockHash,
      at: new Date().toISOString(),
    };
    store.redemptions.push(rec);
    store.campaign = applied;
    results.push({ buyers: rec.buyers, totalTicket, blockHash });
  }

  return results;
}

async function redeemOneBatch(
  providers: any,
  master: WalletRecord,
  contractAddress: string,
  TICKET_COLOR: RawTokenType,
  TOKEN_COLOR: RawTokenType,
  totalTicket: bigint,
  batch: { walletId: string; tickets: bigint }[],
): Promise<string> {
  // ── Build the redeem() call GUARANTEED-ONLY (same shape as settle) ──
  providers.privateStateProvider.setContractAddress(contractAddress);
  await providers.privateStateProvider.set(PRIVATE_STATE_ID, {});

  const compiledContract = getCompiledContract();
  const redeemData: any = await createUnprovenCallTx(providers, {
    compiledContract,
    circuitId: "redeem",
    contractAddress,
    privateStateId: PRIVATE_STATE_ID,
    args: [totalTicket],
  } as any);

  const builtTx: any = redeemData.private.unprovenTx;
  const partitioned: any[] = redeemData.public.partitionedTranscript ?? [];
  const redeemTranscript = partitioned[0] ?? partitioned[1];
  if (!redeemTranscript) throw new Error("redeem produced no transcript");

  const onChainState = await providers.publicDataProvider.queryContractState(contractAddress);
  if (!onChainState) throw new Error("could not query contract state for op lookup");
  const ledgerContractState = LedgerContractState.deserialize(onChainState.serialize());
  const redeemOp = ledgerContractState.operation("redeem");
  if (!redeemOp) throw new Error("redeem operation not found on contract state");

  const callTtl = new Date(Date.now() + 60 * 60_000);
  const redeemProto = new ContractCallPrototype(
    contractAddress,
    "redeem",
    redeemOp,
    redeemTranscript, // guaranteed
    undefined,
    redeemData.private.privateTranscriptOutputs,
    redeemData.private.input,
    redeemData.private.output,
    communicationCommitmentRandomness(),
    "redeem",
  );
  const redeemGuaranteedOffer: UnprovenOffer | undefined = builtTx.guaranteedOffer;
  const redeemIntent = Intent.new(callTtl).addCall(redeemProto);
  const redeemUnproven: any = Transaction.fromParts(
    "undeployed",
    redeemGuaranteedOffer,
    undefined,
    redeemIntent,
  );

  // ── Build EACH buyer's legs: TICKET input + self-addressed TOKEN output ──
  for (const s of batch) {
    const rec = store.walletById(s.walletId);
    if (!rec) throw new Error(`unknown wallet ${s.walletId}`);
    const w = rec.handle.result.wallet;
    await waitForShieldedSync(w);
    // TICKET input: spend the exact ticket coin.
    const { localState, coin } = await findExactCoin(w, TICKET_COLOR, s.tickets);
    const [, ticketInput] = localState.spend(rec.handle.result.zswapSecretKeys, coin, SEGMENT);
    const ticketInputOffer: UnprovenOffer = ZswapOffer.fromInput(ticketInput, TICKET_COLOR, s.tickets);
    // TOKEN output: self-addressed coin worth their tickets (1:1), in segment 0.
    const wantCoin = createShieldedCoinInfo(TOKEN_COLOR, s.tickets);
    const tokenOutput = ZswapOutput.new(
      wantCoin,
      SEGMENT,
      rec.handle.coinPublicKey,
      rec.handle.encryptionPublicKey,
    );
    const tokenOutputOffer: UnprovenOffer = ZswapOffer.fromOutput(tokenOutput, TOKEN_COLOR, s.tickets);
    const buyerLegs: UnprovenOffer = ticketInputOffer.merge(tokenOutputOffer);
    redeemUnproven.guaranteedOffer = redeemUnproven.guaranteedOffer
      ? redeemUnproven.guaranteedOffer.merge(buyerLegs)
      : buyerLegs;
  }

  // ── Pre-flight: TICKET and TOKEN both net to 0 in segment 0 ──
  const seg = checkImbalances(redeemUnproven, SEGMENT, TICKET_COLOR, TOKEN_COLOR);
  emit("redeem", `imbalances(seg 0): TICKET=${seg.a}, TOKEN=${seg.b}`);
  if (seg.a !== 0n) throw new Error(`TICKET does not net to 0 in segment 0 (got ${seg.a})`);
  if (seg.b !== 0n) throw new Error(`TOKEN does not net to 0 in segment 0 (got ${seg.b})`);

  // ── Prove, balance (DUST only), sign, finalize, submit ──
  emit("redeem", "proving combined redemption tx…");
  const merged = await providers.proofProvider.proveTx(redeemUnproven);
  emit("redeem", "combined tx proven; balancing (DUST only) + submitting…");

  await waitForDust(master.handle.result.wallet);

  const ttl = new Date(Date.now() + 10 * 60_000);
  const bound = merged.bind();
  const recipe = await (master.handle.result.wallet as any).balanceFinalizedTransaction(
    bound,
    { shieldedSecretKeys: master.handle.result.zswapSecretKeys, dustSecretKey: master.handle.result.dustSecretKey },
    { ttl, tokenKindsToBalance: ["dust"] },
  );
  const signedRecipe = await (master.handle.result.wallet as any).signRecipe(recipe, (payload: Uint8Array) =>
    master.handle.result.unshieldedKeystore.signData(payload),
  );
  const finalized = await (master.handle.result.wallet as any).finalizeRecipe(signedRecipe);
  const blockHash = await submitToNode(finalized);
  emit("redeem", `REDEMPTION IN BLOCK ${blockHash}`, { blockHash });
  return blockHash;
}

async function readTicketBalance(rec: WalletRecord, ticketCol: RawTokenType): Promise<bigint> {
  return readShieldedBalance(rec.handle.result.wallet, ticketCol);
}

async function waitForApply(providers: any, contractAddress: string, wantRedeemed: bigint) {
  const start = Date.now();
  let applied = await readOnChainCampaign(providers, contractAddress);
  while (Date.now() - start < VERIFY_TIMEOUT_MS) {
    applied = await readOnChainCampaign(providers, contractAddress);
    if (applied && applied.ticketsRedeemed >= wantRedeemed) return applied;
    await sleep(3_000);
  }
  throw new Error(`redemption did NOT apply: ticketsRedeemed=${applied?.ticketsRedeemed ?? "null"} < ${wantRedeemed}`);
}
