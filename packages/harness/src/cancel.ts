/**
 * cancel.ts — presale `cancel` execution (TOKENX returned, NIGHT refunded).
 *
 * The exact mirror of exchange.ts's guaranteed-only construction, only the
 * circuitId ("cancel"), the args ([totalToken, totalNight, recipient]), and the
 * leg shape change:
 *   - each buyer provides a TOKENX INPUT leg (localState.spend on their TOKENX coin),
 *     folded into the ONE guaranteed offer exactly like the old buyer legs;
 *   - the contract's `sendShielded(nightVault, recipient, totalNight)` creates the
 *     NIGHT output to `recipient` (the buyer's raw 32-byte coin public key);
 *   - NIGHT and TOKENX both net to 0 in segment 0.
 *
 * `cancel` needs NO secret (a holder authenticates by spending real TOKENX), so
 * the MASTER proves the call (CompiledContract via the default zero-secret
 * witnesses) and balances DUST. Because the contract sends NIGHT to ONE recipient,
 * each buyer is cancelled as its own tx (one recipient per cancel call).
 */

import { store, type WalletRecord, type CancelRecord } from "./store.ts";
import { emit } from "./events.ts";
import { getCompiledContract } from "./contract.ts";
import { checkImbalances } from "./exchange.ts";
import {
  PRIVATE_STATE_ID,
  SEGMENT,
  NIGHT_COLOR,
  tokenXColor,
  findExactCoin,
  readOnChainCampaign,
  submitToNode,
  waitForDust,
  waitForShieldedSync,
  sleep,
  cpkBytes,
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

export interface CancelBatchResult {
  buyers: string[];
  totalToken: bigint;
  totalNight: bigint;
  blockHash: string;
}

/**
 * Cancel holders' TOKENX → NIGHT refund. `walletIds` restricts to those buyers;
 * otherwise every buyer that currently holds TOKENX on-chain is cancelled. One tx
 * per buyer (the contract refunds NIGHT to a single recipient per cancel call).
 */
export async function cancelAll(walletIds?: string[]): Promise<CancelBatchResult[]> {
  const master = await getMaster();
  const providers = await getMasterProviders();
  const contractAddress = store.contractAddress;
  const TOKENX_COLOR: RawTokenType = tokenXColor(contractAddress);

  const before = await readOnChainCampaign(providers, contractAddress);
  if (!before) throw new Error("could not read on-chain campaign");
  if (before.status !== 0) throw new Error(`cancel: sale status is ${before.status} (not open)`);
  const price = before.price;

  // Determine holders: buyers whose on-chain TOKENX balance > 0.
  let candidates = store.buyers();
  if (walletIds && walletIds.length) {
    const set = new Set(walletIds);
    candidates = candidates.filter((w) => set.has(w.id));
  }

  const specs: { walletId: string; tokens: bigint }[] = [];
  for (const rec of candidates) {
    await waitForShieldedSync(rec.handle.result.wallet);
    const bal = await readShieldedBalance(rec.handle.result.wallet, TOKENX_COLOR);
    if (bal > 0n) {
      specs.push({ walletId: rec.id, tokens: bal });
      emit("cancel", `holder ${rec.id} has ${bal} TOKENX`, { walletId: rec.id });
    }
  }
  if (!specs.length) throw new Error("no TOKENX holders to cancel");

  emit("cancel", `cancelling ${specs.length} holder(s) (one tx each)`);

  const results: CancelBatchResult[] = [];
  for (const spec of specs) {
    const totalToken = spec.tokens;
    const totalNight = price * totalToken;
    const rec = store.walletById(spec.walletId);
    if (!rec) throw new Error(`unknown wallet ${spec.walletId}`);

    const pre = await readOnChainCampaign(providers, contractAddress);
    if (!pre) throw new Error("could not read on-chain campaign");
    emit("cancel", `cancelling ${spec.walletId}: ${totalToken} TOKENX → ${totalNight} NIGHT refund`, {
      walletId: spec.walletId,
    });

    const blockHash = await cancelOne(providers, master, rec, contractAddress, TOKENX_COLOR, totalToken, totalNight);

    // Verify tokensSold decreased by this amount.
    const wantSold = pre.tokensSold - totalToken;
    const applied = await waitForApply(providers, contractAddress, wantSold);
    emit("cancel", `APPLIED: tokensSold ${pre.tokensSold}→${applied.tokensSold}, cancelCount=${applied.cancelCount}`, {
      blockHash,
    });

    // Record cancel offer (synthetic) + the cancel record.
    const oid = store.nextOfferId();
    store.offers.set(oid, {
      id: oid,
      walletId: spec.walletId,
      tokens: totalToken,
      night: totalNight,
      kind: "cancel",
      status: "cancelled",
    });
    const cr: CancelRecord = {
      id: store.nextCancelId(),
      buyers: [spec.walletId],
      totalToken,
      totalNight,
      blockHash,
      at: new Date().toISOString(),
    };
    store.cancels.push(cr);
    store.campaign = applied;
    results.push({ buyers: cr.buyers, totalToken, totalNight, blockHash });
  }

  return results;
}

async function cancelOne(
  providers: any,
  master: WalletRecord,
  buyer: WalletRecord,
  contractAddress: string,
  TOKENX_COLOR: RawTokenType,
  totalToken: bigint,
  totalNight: bigint,
): Promise<string> {
  // ── Build the cancel() call GUARANTEED-ONLY (same shape as exchange) ──
  // cancel needs no secret — the default zero-secret private state + witnesses suffice.
  providers.privateStateProvider.setContractAddress(contractAddress);
  await providers.privateStateProvider.set(PRIVATE_STATE_ID, {});

  const recipient = cpkBytes(buyer.handle);
  // The contract's sendShielded creates a NIGHT output to the buyer's coin public key,
  // but encrypting that output needs the buyer's ENCRYPTION key. createUnprovenCallTx's
  // default resolver only knows the prover's (master's) own key + the burn address, so
  // supply the recipient mapping coinPublicKey(hex) → encryptionPublicKey explicitly.
  const encMap = new Map<any, any>([[buyer.handle.coinPublicKey, buyer.handle.encryptionPublicKey]]);
  const compiledContract = getCompiledContract();
  const cancelData: any = await createUnprovenCallTx(providers, {
    compiledContract,
    circuitId: "cancel",
    contractAddress,
    privateStateId: PRIVATE_STATE_ID,
    args: [totalToken, totalNight, recipient],
    additionalCoinEncPublicKeyMappings: encMap,
  } as any);

  const builtTx: any = cancelData.private.unprovenTx;
  const partitioned: any[] = cancelData.public.partitionedTranscript ?? [];
  const cancelTranscript = partitioned[0] ?? partitioned[1];
  if (!cancelTranscript) throw new Error("cancel produced no transcript");

  const onChainState = await providers.publicDataProvider.queryContractState(contractAddress);
  if (!onChainState) throw new Error("could not query contract state for op lookup");
  const ledgerContractState = LedgerContractState.deserialize(onChainState.serialize());
  const cancelOp = ledgerContractState.operation("cancel");
  if (!cancelOp) throw new Error("cancel operation not found on contract state");

  const callTtl = new Date(Date.now() + 60 * 60_000);
  const cancelProto = new ContractCallPrototype(
    contractAddress,
    "cancel",
    cancelOp,
    cancelTranscript, // guaranteed
    undefined,
    cancelData.private.privateTranscriptOutputs,
    cancelData.private.input,
    cancelData.private.output,
    communicationCommitmentRandomness(),
    "cancel",
  );
  const cancelGuaranteedOffer: UnprovenOffer | undefined = builtTx.guaranteedOffer;
  const cancelIntent = Intent.new(callTtl).addCall(cancelProto);
  const cancelUnproven: any = Transaction.fromParts(
    "undeployed",
    cancelGuaranteedOffer,
    undefined,
    cancelIntent,
  );

  // ── Build the buyer's TOKENX INPUT leg and FOLD into the GUARANTEED offer ──
  const w = buyer.handle.result.wallet;
  await waitForShieldedSync(w);
  const { localState, coin } = await findExactCoin(w, TOKENX_COLOR, totalToken);
  const [, tokenInput] = localState.spend(buyer.handle.result.zswapSecretKeys, coin, SEGMENT);
  const tokenInputOffer: UnprovenOffer = ZswapOffer.fromInput(tokenInput, TOKENX_COLOR, totalToken);
  cancelUnproven.guaranteedOffer = cancelUnproven.guaranteedOffer
    ? cancelUnproven.guaranteedOffer.merge(tokenInputOffer)
    : tokenInputOffer;

  // ── Pre-flight: NIGHT and TOKENX both net to 0 in segment 0 ──
  // (the contract's sendShielded provides the NIGHT output + receiveShielded
  // absorbs the TOKENX input — both reconcile against the buyer's input leg.)
  const seg = checkImbalances(cancelUnproven, SEGMENT, NIGHT_COLOR, TOKENX_COLOR);
  emit("cancel", `imbalances(seg 0): NIGHT=${seg.a}, TOKENX=${seg.b}`);
  if (seg.a !== 0n) throw new Error(`NIGHT does not net to 0 in segment 0 (got ${seg.a})`);
  if (seg.b !== 0n) throw new Error(`TOKENX does not net to 0 in segment 0 (got ${seg.b})`);

  // ── Prove, balance (DUST only), sign, finalize, submit ──
  emit("cancel", "proving cancel tx…");
  const merged = await providers.proofProvider.proveTx(cancelUnproven);
  emit("cancel", "cancel tx proven; balancing (DUST only) + submitting…");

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
  emit("cancel", `CANCEL IN BLOCK ${blockHash}`, { blockHash });
  return blockHash;
}

async function waitForApply(providers: any, contractAddress: string, wantSold: bigint) {
  const start = Date.now();
  let applied = await readOnChainCampaign(providers, contractAddress);
  while (Date.now() - start < VERIFY_TIMEOUT_MS) {
    applied = await readOnChainCampaign(providers, contractAddress);
    if (applied && applied.tokensSold <= wantSold) return applied;
    await sleep(3_000);
  }
  throw new Error(`cancel did NOT apply: tokensSold=${applied?.tokensSold ?? "null"} > ${wantSold}`);
}
