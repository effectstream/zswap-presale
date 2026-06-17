/**
 * real-buyer.ts — Phase 3 spike: a REAL buyer proves their OWN offer; the operator
 * merges it into the gated `exchange`.
 *
 * The operator can't prove a real buyer's NIGHT spend (it lacks their key). So the
 * buyer builds + proves their own UNBALANCED offer (NIGHT input + self-addressed TOKENX
 * output, NO contract call), serializes it, and POSTs the bytes. The operator
 * deserializes K such proven offers, builds the gated `exchange` call (it holds the
 * intermediary secret), proves it, and MERGES the buyer offers in — one atomic tx that
 * nets to 0 in segment 0, submitted via the balancer.
 *
 * This is batcher/settlement.ts's proven-merge pattern (Transaction.merge of a proven
 * contract call with proven, contract-free buyer offers — legal because only one side
 * carries a contract interaction) applied to the gated `exchange` circuit. The proven
 * "unbound" wire form round-trips via Transaction.deserialize("signature","proof",
 * "pre-binding", …) — the same markers the balancing adapter uses to ingest txs.
 */

import { store, type WalletRecord } from "./store.ts";
import { emit } from "./events.ts";
import { getCompiledContract } from "./contract.ts";
import { createWitnesses } from "@midnight-preorder/contract-preorder";
import {
  PRIVATE_STATE_ID,
  SEGMENT,
  NIGHT_COLOR,
  tokenXColor,
  createShieldedCoinInfo,
  findExactCoin,
  submitViaBalancer,
  waitForShieldedSync,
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
import { getMasterProviders } from "./wallet-manager.ts";
import { checkImbalances, deserializeProvenBuyerOffer } from "./exchange.ts";
import { verifyOfferWellFormed, collectNullifiers } from "./validator.ts";

/**
 * BUYER side (would run in the browser). Build the buyer's unbalanced NIGHT→TOKENX
 * offer — NIGHT input (their funded coin) + self-addressed TOKENX output, NO contract
 * call — and PROVE it on its own. Returns the serialized proven ("unbound") tx, ready
 * to POST to the operator. The buyer is funded with EXACTLY price·tokens NIGHT (the
 * exact-coin path; the real browser flow spends any coin >= cost + change).
 */
export async function buildProvenBuyerOffer(
  buyer: WalletRecord,
  tokens: bigint,
  night: bigint,
  contractAddress: string,
): Promise<Uint8Array> {
  // The proof server is shared; the offer already carries the buyer's own spend
  // authorization (localState.spend with the buyer's zswapSecretKeys), so proving it
  // here is equivalent to the buyer proving it client-side.
  const providers = await getMasterProviders();
  const TOKENX_COLOR: RawTokenType = tokenXColor(contractAddress);

  const w = buyer.handle.result.wallet;
  await waitForShieldedSync(w);
  const { localState, coin } = await findExactCoin(w, NIGHT_COLOR, night);
  const [, nightInput] = localState.spend(buyer.handle.result.zswapSecretKeys, coin, SEGMENT);
  const nightInputOffer: UnprovenOffer = ZswapOffer.fromInput(nightInput, NIGHT_COLOR, night);

  const wantCoin = createShieldedCoinInfo(TOKENX_COLOR, tokens);
  const tokenOutput = ZswapOutput.new(
    wantCoin,
    SEGMENT,
    buyer.handle.coinPublicKey,
    buyer.handle.encryptionPublicKey,
  );
  const tokenOutputOffer: UnprovenOffer = ZswapOffer.fromOutput(tokenOutput, TOKENX_COLOR, tokens);
  const buyerLegs: UnprovenOffer = nightInputOffer.merge(tokenOutputOffer);

  // A bare offer transaction (no contract call) — unbalanced on its own; it only nets
  // once merged with the contract's `exchange` (which mints TOKENX + banks the NIGHT).
  const unprovenBuyerTx: any = Transaction.fromParts("undeployed", buyerLegs, undefined, undefined);
  const proven = await providers.proofProvider.proveTx(unprovenBuyerTx);
  return proven.serialize() as Uint8Array;
}

/**
 * Validate a POSTed proven buyer offer before accumulating it. Checks, cheap → expensive:
 *   - deserializes (a malformed / wrong-stage blob throws);
 *   - claimed NIGHT == price·tokens, and the offer's OWN segment-0 deltas are exactly
 *     { NIGHT: +night, TOKENX: -tokens } — the offer really spends `night` and takes
 *     `tokens` TOKENX of THIS contract's color, matching the metadata;
 *   - CRYPTO (Phase 4): `wellFormed` verifies the ZK proofs, rejecting forged / made-up
 *     coins (see validator.ts — the reference's security-critical check).
 *
 * Returns the offer's nullifiers so the caller can dedup (no double-counting the same
 * coin toward 90%). Chain liveness (nullifier-spent on chain / merkle-root-known) is
 * Phase B. Throws on any invalid offer.
 */
export function validatePostedOffer(
  provenTx: Uint8Array,
  tokens: bigint,
  night: bigint,
  contractAddress: string,
): { nullifiers: string[] } {
  if (tokens <= 0n) throw new Error("tokens must be > 0");
  const tx = deserializeProvenBuyerOffer(provenTx); // throws on a malformed / wrong-stage blob
  const TOKENX_COLOR: RawTokenType = tokenXColor(contractAddress);
  const seg = checkImbalances(tx, SEGMENT, NIGHT_COLOR, TOKENX_COLOR);
  if (seg.a !== night) throw new Error(`offer NIGHT delta ${seg.a} != expected +${night} (price·tokens)`);
  if (seg.b !== -tokens) throw new Error(`offer TOKENX delta ${seg.b} != expected -${tokens}`);
  // Crypto: verify the ZK proofs (rejects forged offers that would inflate the 90% count).
  verifyOfferWellFormed(tx, new Date());
  return { nullifiers: collectNullifiers(tx) };
}

/**
 * Operator-local double-spend dedup: reject a POSTed offer whose nullifier we've already
 * accumulated (the same coin POSTed twice would double-count toward 90%). Throws on a
 * duplicate; otherwise records the nullifiers. (Chain-wide spent detection is Phase B.)
 */
export function registerOfferNullifiers(nullifiers: string[]): void {
  for (const n of nullifiers) {
    if (store.acceptedNullifiers.has(n)) {
      throw new Error(`duplicate offer — nullifier already accumulated: ${n.slice(0, 16)}…`);
    }
  }
  for (const n of nullifiers) store.acceptedNullifiers.add(n);
}

export interface RealBuyerResult {
  blockHash: string;
  totalToken: bigint;
  totalNight: bigint;
  buyers: number;
}

/**
 * OPERATOR side. Given K serialized, proven buyer offers (from POSTs), build the gated
 * `exchange(totalToken, totalNight)` call (real intermediary secret), prove it ALONE,
 * then MERGE every proven buyer offer in. The merge is legal because only the exchange
 * tx carries a contract interaction. Pre-flight asserts NIGHT + TOKENX both net to 0 in
 * segment 0, then submits via the balancer (DUST + submit).
 */
export async function exchangeProvenBuyerOffers(
  serializedBuyerTxs: Uint8Array[],
  totalToken: bigint,
  totalNight: bigint,
): Promise<RealBuyerResult> {
  if (!store.secrets) throw new Error("real-buyer: no deploy secrets on store (redeploy first)");
  if (!serializedBuyerTxs.length) throw new Error("real-buyer: no buyer offers");
  const providers = await getMasterProviders();
  const contractAddress = store.contractAddress;
  const TOKENX_COLOR: RawTokenType = tokenXColor(contractAddress);

  // ── Build the gated exchange() call GUARANTEED-ONLY (real intermediary secret) ──
  const intSecret = store.secrets.intermediarySecret;
  providers.privateStateProvider.setContractAddress(contractAddress);
  await providers.privateStateProvider.set(PRIVATE_STATE_ID, {
    intermediarySecret: intSecret,
    ownerSecret: store.secrets.ownerSecret,
  });
  const compiledContract = getCompiledContract(createWitnesses(intSecret, store.secrets.ownerSecret));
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

  const onChainState = await providers.publicDataProvider.queryContractState(contractAddress);
  if (!onChainState) throw new Error("could not query contract state for op lookup");
  const ledgerContractState = LedgerContractState.deserialize(onChainState.serialize());
  const exchangeOp = ledgerContractState.operation("exchange");
  if (!exchangeOp) throw new Error("exchange operation not found on contract state");

  const proto = new ContractCallPrototype(
    contractAddress,
    "exchange",
    exchangeOp,
    exchangeTranscript,
    undefined,
    exchangeData.private.privateTranscriptOutputs,
    exchangeData.private.input,
    exchangeData.private.output,
    communicationCommitmentRandomness(),
    "exchange",
  );
  const intent = Intent.new(new Date(Date.now() + 60 * 60_000)).addCall(proto);
  const exchangeUnproven: any = Transaction.fromParts("undeployed", builtTx.guaranteedOffer, undefined, intent);

  // ── Prove the exchange call ALONE (unbalanced), then MERGE the proven buyer offers ──
  emit("exchange", `real-buyer: proving the gated exchange call (totalToken=${totalToken}, totalNight=${totalNight})…`);
  let merged: any = await providers.proofProvider.proveTx(exchangeUnproven);
  for (const raw of serializedBuyerTxs) {
    const buyerTx = deserializeProvenBuyerOffer(raw);
    merged = merged.merge(buyerTx);
  }
  emit("exchange", `real-buyer: merged the exchange call with ${serializedBuyerTxs.length} proven buyer offer(s)`);

  // ── Pre-flight: NIGHT + TOKENX both net to 0 in segment 0 ──
  const seg = checkImbalances(merged, SEGMENT, NIGHT_COLOR, TOKENX_COLOR);
  emit("exchange", `real-buyer: imbalances(seg 0) NIGHT=${seg.a}, TOKENX=${seg.b}`);
  if (seg.a !== 0n) throw new Error(`NIGHT does not net to 0 in segment 0 (got ${seg.a})`);
  if (seg.b !== 0n) throw new Error(`TOKENX does not net to 0 in segment 0 (got ${seg.b})`);

  emit("exchange", "real-buyer: merged tx assembled; forwarding to the balancing batcher (DUST + submit)…");
  const blockHash = await submitViaBalancer(merged);
  emit("exchange", `real-buyer: SUBMITTED via balancer: ${blockHash}`, { blockHash });
  return { blockHash, totalToken, totalNight, buyers: serializedBuyerTxs.length };
}
