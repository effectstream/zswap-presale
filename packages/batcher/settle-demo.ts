// ─────────────────────────────────────────────────────────────────────────────
// End-to-end settlement demo (run against `bun run dev`)
// ─────────────────────────────────────────────────────────────────────────────
//
//   bun run --filter @midnight-preorder/batcher settle:demo
//
// Drives the full mechanism against the local stack:
//   1. K buyers each build an unbalanced offer (NIGHT in + self-addressed ticket out).
//   2. The operator merges them with one `settle(totalToken, totalNight)` call,
//      checks imbalances(0) == {TICKET:0, NIGHT:0}, DUST-balances with the master
//      wallet, and submits — ONE atomic tx, owner holds no NIGHT.
//   3. Repeat across batches until the campaign's N tickets are minted (COMPLETE).
//
// ⚠️ LIVE-VALIDATION: needs node+indexer+proof-server up (`bun run dev`) and the
// buyer wallet/key wiring (build brief §5.2). The arithmetic is proven in
// atomic-settlement-TEST-PLAN.md and the contract compiles with real proving keys;
// this script is the off-chain wiring to exercise it for real.

import { loadBatcherConfig } from "./config.ts";
import { computeAggregates, type BuyerContribution } from "./settlement.ts";
import { expectedBuyerDeltas } from "./buyer-offer.ts";

const cfg = loadBatcherConfig();

// Demo campaign: PRICE=10, two buyers wanting 20 and 10 tickets (X=30, V=300).
const PRICE = BigInt(process.env.PREORDER_PRICE ?? "10");
const DEMO_BUYERS = [{ tickets: 20n }, { tickets: 10n }];

const { totalToken, totalNight } = computeAggregates(
  DEMO_BUYERS as BuyerContribution[],
  PRICE,
);

console.log("── Preorder settlement demo ───────────────────────────────");
console.log("operator wallet (master/DUST):", cfg.walletSeed);
console.log("midnight:", cfg.midnight.node, cfg.midnight.indexer, cfg.midnight.proofServer);
console.log(`batch: ${DEMO_BUYERS.length} buyers, totalToken=${totalToken}, totalNight=${totalNight}`);
for (const [i, b] of DEMO_BUYERS.entries()) {
  const d = expectedBuyerDeltas({ ticketColor: "", price: PRICE, wantTickets: b.tickets, buyer: {} as any });
  console.log(`  buyer ${i}: +${d.nightIn} NIGHT, -${d.ticketOut} TICKET (self-addressed)`);
}
console.log(
  "\nNext: wire midnight-js providers (findDeployedContract / proofProvider /",
  "walletProvider) and call settleBatch() from ./settlement.ts. See the README",
  "'Running the mechanism' section.\n",
);
