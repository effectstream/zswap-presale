// ─────────────────────────────────────────────────────────────────────────────
// Empirically measure the per-block ZSwap ceiling for THIS settlement mechanism.
//
//   bun run --filter @midnight-preorder/batcher measure
//
// HOW: a Midnight block bounds a tx by a cost model (verify.rs). The binding
// dimension for ZSwap is `block_usage = 200_000` (NOT the 1 MiB byte limit). We
// reproduce the node's exact rejection OFFLINE: build N proven ZSwap proofs,
// `mockProve()` (proof-SIZE-accurate, no proof server), then
// `params.normalizeFullness(tx.cost(params))` — which throws "exceeded block
// limits" at the identical point the live node returns BlockLimitExceeded. So
// this is the true empirical ceiling, not an estimate (a live submit rejects at
// the same N).
//
// Inputs and outputs are the SAME proof size (INPUT_PROOF_SIZE ==
// OUTPUT_PROOF_SIZE == 4_832 B, zswap/src/structure.rs:629), so an output-only
// tx faithfully proxies the per-block PROOF count. A buyer = 1 NIGHT input +
// 1 ticket output = 2 proofs, so buyer pairs = floor(proof ceiling / 2), minus
// the one settle contract-call proof.

import "@midnight-ntwrk/onchain-runtime-v3";
import * as L from "@midnight-ntwrk/ledger-v8";

const params = L.LedgerParameters.initialParameters();
const TOKEN = L.shieldedToken().raw; // native color; any RawTokenType behaves identically

function buildOutputsTx(n: number) {
  let offer: any | undefined;
  for (let i = 0; i < n; i++) {
    const coin = L.createShieldedCoinInfo(TOKEN, BigInt(i + 1));
    const out = L.ZswapOutput.new(
      coin,
      0,
      L.sampleCoinPublicKey(),
      L.sampleEncryptionPublicKey(),
    );
    const o = L.ZswapOffer.fromOutput(out, coin.type, coin.value);
    offer = offer ? offer.merge(o) : o;
  }
  return L.Transaction.fromParts("undeployed", offer);
}

function measure(n: number) {
  const proven = buildOutputsTx(n).mockProve();
  const cost = proven.cost(params);
  const bytes = proven.serialize().length;
  let fits = true;
  try {
    params.normalizeFullness(cost);
  } catch {
    fits = false;
  }
  return {
    n,
    blockUsage: Number(cost.blockUsage),
    bytesWritten: Number(cost.bytesWritten),
    serialized: bytes,
    fits,
  };
}

console.log("Measuring per-block ZSwap proof ceiling (offline, real cost model)\n");
console.log("n  | block_usage/200000 | bytes_written/50000 | serialized bytes | fits");
console.log("---+--------------------+---------------------+------------------+-----");

let lastOk = 0;
let firstFail = 0;
for (let n = 1; n <= 80; n++) {
  const m = measure(n);
  if (n <= 2 || n % 5 === 0 || (n >= 35 && n <= 42)) {
    console.log(
      `${String(m.n).padStart(2)} | ${String(m.blockUsage).padStart(7)} / 200000 | ` +
        `${String(m.bytesWritten).padStart(6)} / 50000 | ${String(m.serialized).padStart(9)} | ${m.fits ? "yes" : "NO"}`,
    );
  }
  if (m.fits) lastOk = n;
  else {
    firstFail = n;
    break;
  }
}

const a = measure(10);
const b = measure(20);
const perProof = (b.blockUsage - a.blockUsage) / 10;

console.log("\n────────────────────────────────────────────────────────────");
console.log(`block_usage budget per block : 200,000`);
console.log(`block_usage per ZSwap proof  : ~${perProof.toFixed(0)}`);
console.log(`MAX ZSwap proofs per block   : ${lastOk}  (n=${firstFail} exceeds)`);
console.log(
  `MAX buyer in+out PAIRS/block : ~${Math.floor((lastOk - 1) / 2)}  ` +
    `(2 proofs/buyer; −1 proof for the settle contract call)`,
);
console.log("────────────────────────────────────────────────────────────");
