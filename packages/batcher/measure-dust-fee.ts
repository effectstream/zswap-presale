// ─────────────────────────────────────────────────────────────────────────────
// Measure the DUST fee (in SPECKs) per ZSwap proof — the sibling of
// measure-block-ceiling.ts, but reading Transaction.fees(params) instead of
// .cost(params). OFFLINE: mockProve() gives proof-SIZE-accurate stand-ins, and
// fees() is cost-derived, so the per-leg SPECK fee is faithful without a proof
// server. (The contract-call fee needs a real proven call → measure-settle-cost.)
//
//   bun run --filter @midnight-preorder/batcher measure-dust
//
import "@midnight-ntwrk/onchain-runtime-v3";
import * as L from "@midnight-ntwrk/ledger-v8";

const params = L.LedgerParameters.initialParameters();
const TOKEN = L.shieldedToken().raw;

function buildOutputsTx(n: number) {
  let offer: any | undefined;
  for (let i = 0; i < n; i++) {
    const coin = L.createShieldedCoinInfo(TOKEN, BigInt(i + 1));
    const out = L.ZswapOutput.new(coin, 0, L.sampleCoinPublicKey(), L.sampleEncryptionPublicKey());
    const o = L.ZswapOffer.fromOutput(out, coin.type, coin.value);
    offer = offer ? offer.merge(o) : o;
  }
  return L.Transaction.fromParts("undeployed", offer);
}

console.log("feePrices:", JSON.stringify((params as any).feePrices));
console.log();
console.log(" n | fees(SPECKs)      | Δfees (per +1 proof) | blockUsage | fees/blockUsage");
console.log("---+-------------------+----------------------+------------+----------------");

let prev = 0n;
for (const n of [0, 1, 2, 3, 5, 10, 16, 18, 20, 30, 36, 38]) {
  let fees = 0n;
  let blockUsage = 0n;
  if (n === 0) {
    // empty tx baseline (envelope-only) — fromParts needs an offer, so n=0 is skipped to 1's delta
    console.log("  0 | (baseline via Δ)  |                      |            |");
    continue;
  }
  const proven = buildOutputsTx(n).mockProve();
  fees = proven.fees(params);
  const cost = proven.cost(params);
  blockUsage = cost.blockUsage;
  const d = prev > 0n ? fees - prev : 0n;
  const perProofMarginal = prev > 0n ? `${d}` : "—";
  console.log(
    `${String(n).padStart(2)} | ${String(fees).padStart(17)} | ${String(perProofMarginal).padStart(20)} | ` +
      `${String(blockUsage).padStart(10)} | ${(Number(fees) / Number(blockUsage)).toFixed(3)}`,
  );
  prev = fees;
}
