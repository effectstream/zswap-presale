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
  networkUrls,
  PRIVATE_STATE_ID,
  SEGMENT,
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
import { checkImbalances, deserializeProvenBuyerOffer, decodePostedOffer } from "./exchange.ts";
import { verifyOfferWellFormed, collectNullifiers } from "./validator.ts";
import { extractOfferInputRoots } from "./extract-root.ts";

// The sync-node's liveness API (Phase 4B): spent_nullifiers (Midnight:Nullifier primitive)
// + known_roots (the known-roots poller). Default the dev sync-node port.
const NODE_LIVENESS_BASE = process.env["NODE_LIVENESS_BASE"] ?? process.env["SYNC_URL"] ?? "http://127.0.0.1:9999";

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
  const USDMX_COLOR: RawTokenType = tokenXColor(store.tokenswapAddress); // the payment token

  const w = buyer.handle.result.wallet;
  await waitForShieldedSync(w);
  const { localState, coin } = await findExactCoin(w, USDMX_COLOR, night);
  const [, payInput] = localState.spend(buyer.handle.result.zswapSecretKeys, coin, SEGMENT);
  const payInputOffer: UnprovenOffer = ZswapOffer.fromInput(payInput, USDMX_COLOR, night);

  const wantCoin = createShieldedCoinInfo(TOKENX_COLOR, tokens);
  const tokenOutput = ZswapOutput.new(
    wantCoin,
    SEGMENT,
    buyer.handle.coinPublicKey,
    buyer.handle.encryptionPublicKey,
  );
  const tokenOutputOffer: UnprovenOffer = ZswapOffer.fromOutput(tokenOutput, TOKENX_COLOR, tokens);
  const buyerLegs: UnprovenOffer = payInputOffer.merge(tokenOutputOffer);

  // A bare offer transaction (no contract call) — unbalanced on its own; it only nets
  // once merged with the contract's `exchange` (which mints TOKENX + banks the NIGHT).
  const unprovenBuyerTx: any = Transaction.fromParts(networkUrls.id, buyerLegs, undefined, undefined);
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
 * Returns the offer's nullifiers (for dedup) and input merkle roots (for the chain
 * root-known liveness check). Throws on any invalid offer.
 */
export function validatePostedOffer(
  provenTx: Uint8Array,
  tokens: bigint,
  night: bigint,
  contractAddress: string,
): { nullifiers: string[]; inputRoots: string[] } {
  if (tokens <= 0n) throw new Error("tokens must be > 0");
  // Guard: the USDMx color derives from the tokenswap address; an empty one would feed rawTokenType
  // an empty buffer ("failed to fill whole buffer"). Surface a clear, actionable message instead.
  if (!store.tokenswapAddress) {
    throw new Error("operator has no tokenswap (USDMx) address set — deploy a presale (or call /api/tokenswap/config) first");
  }
  // Stage-tolerant decode: a DApp-connector wallet (Lace) POSTs a BOUND ("binding" /
  // pedersen-schnorr) offer via makeIntent; our built-in wallet POSTs an unbound
  // ("pre-binding" / embedded-fr) one. Accept either.
  const { tx, stage } = decodePostedOffer(provenTx); // throws only on a truly malformed blob
  const TOKENX_COLOR: RawTokenType = tokenXColor(contractAddress);
  const USDMX_COLOR: RawTokenType = tokenXColor(store.tokenswapAddress); // the payment token
  // Log per-segment imbalances — reveals which segment the wallet placed the legs in
  // (segment 0 must carry them, else the merged exchange won't net).
  const perSeg: Record<string, { usdmx: string; tokenx: string }> = {};
  for (const s of [0, 1, 2]) {
    try {
      const r = checkImbalances(tx, s, USDMX_COLOR, TOKENX_COLOR);
      if (r.a !== 0n || r.b !== 0n) perSeg[`seg${s}`] = { usdmx: r.a.toString(), tokenx: r.b.toString() };
    } catch {
      /* segment absent */
    }
  }
  emit("offers", `posted offer: stage=${stage} imbalances=${JSON.stringify(perSeg)}`);
  const seg = checkImbalances(tx, SEGMENT, USDMX_COLOR, TOKENX_COLOR);
  if (seg.a !== night) throw new Error(`offer USDMx delta ${seg.a} != expected +${night} (price·tokens) [stage=${stage}, segments=${JSON.stringify(perSeg)}]`);
  if (seg.b !== -tokens) throw new Error(`offer TOKENX delta ${seg.b} != expected -${tokens} [stage=${stage}, segments=${JSON.stringify(perSeg)}]`);
  // Crypto: verify the ZK proofs (rejects forged offers that would inflate the 90% count).
  verifyOfferWellFormed(tx, new Date());
  return { nullifiers: collectNullifiers(tx), inputRoots: extractOfferInputRoots(tx) };
}

async function nodeJson(path: string): Promise<any> {
  const res = await fetch(`${NODE_LIVENESS_BASE}${path}`, { signal: AbortSignal.timeout(5_000) });
  if (!res.ok) throw new Error(`sync-node ${path} → ${res.status}`);
  return await res.json();
}

/**
 * Phase 4B chain liveness: reject an offer whose input coin is already spent on chain
 * (nullifier in spent_nullifiers) or whose input merkle root isn't a known recent chain
 * root (fabricated / aged out). Queries the sync-node's liveness API. Together with the
 * crypto check + local dedup, this makes an accumulated offer provably settle-able — so
 * the 90% trigger is trustworthy. Throws on a non-live offer.
 */
export async function checkOfferLiveness(nullifiers: string[], inputRoots: string[]): Promise<void> {
  for (const n of nullifiers) {
    const { spent } = await nodeJson(`/api/liveness/nullifier?n=${encodeURIComponent(n)}`);
    if (spent) throw new Error(`offer rejected: input coin already spent on chain (nullifier ${n.slice(0, 16)}…)`);
  }
  for (const r of inputRoots) {
    // The known-roots poller lags the chain by a few seconds; retry briefly so a freshly
    // created root isn't a false reject.
    let known = false;
    for (let i = 0; i < 6 && !known; i++) {
      ({ known } = await nodeJson(`/api/liveness/root?root=${encodeURIComponent(r)}`));
      if (!known) await new Promise((res) => setTimeout(res, 2_000));
    }
    if (!known) throw new Error(`offer rejected: input merkle root not a known recent chain root (${r.slice(0, 18)}…)`);
  }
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
  const USDMX_COLOR: RawTokenType = tokenXColor(store.tokenswapAddress); // the payment token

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
  const exchangeUnproven: any = Transaction.fromParts(networkUrls.id, builtTx.guaranteedOffer, undefined, intent);

  // ── Prove the exchange call ALONE (unbalanced), then MERGE the proven buyer offers ──
  emit("exchange", `real-buyer: proving the gated exchange call (totalToken=${totalToken}, totalNight=${totalNight})…`);
  let merged: any = await providers.proofProvider.proveTx(exchangeUnproven);
  for (const raw of serializedBuyerTxs) {
    const buyerTx = deserializeProvenBuyerOffer(raw);
    merged = merged.merge(buyerTx);
  }
  emit("exchange", `real-buyer: merged the exchange call with ${serializedBuyerTxs.length} proven buyer offer(s)`);

  // ── Pre-flight: USDMx + TOKENX both net to 0 in segment 0 ──
  const seg = checkImbalances(merged, SEGMENT, USDMX_COLOR, TOKENX_COLOR);
  emit("exchange", `real-buyer: imbalances(seg 0) USDMx=${seg.a}, TOKENX=${seg.b}`);
  if (seg.a !== 0n) throw new Error(`USDMx does not net to 0 in segment 0 (got ${seg.a})`);
  if (seg.b !== 0n) throw new Error(`TOKENX does not net to 0 in segment 0 (got ${seg.b})`);

  emit("exchange", "real-buyer: merged tx assembled; forwarding to the balancing batcher (DUST + submit)…");
  const blockHash = await submitViaBalancer(merged);
  emit("exchange", `real-buyer: SUBMITTED via balancer: ${blockHash}`, { blockHash });
  return { blockHash, totalToken, totalNight, buyers: serializedBuyerTxs.length };
}
