// ─────────────────────────────────────────────────────────────────────────────
// Owner-side settlement orchestrator (build brief §3, §6)
// ─────────────────────────────────────────────────────────────────────────────
//
// Given N proven, unbalanced buyer offers, build ONE atomic settlement tx and
// submit it. The owner holds NO NIGHT — the master/DUST wallet only pays fees.
//
// Flow (arithmetic proven in atomic-settlement-TEST-PLAN.md; on-chain half proven
// by the compiled `settle` circuit):
//
//   1. totalToken = Σ buyer tickets;  totalNight = Σ buyer NIGHT = price·totalToken.
//   2. findDeployedContract → contract.callTx.settle(totalToken, totalNight)
//        → owner UnprovenTransaction (the single contract interaction).
//   3. proveTx(owner) → UnboundTransaction.
//   4. merge() the proven owner tx with each proven buyer offer. Buyers carry NO
//        contract interaction, so merge is legal; binding_randomness sums
//        homomorphically. Everything lands in segment 0 (guaranteed).
//   5. PRE-FLIGHT CHECK (build brief §1.1): imbalances(0) must read
//        { TICKET: 0, NIGHT: 0 } BEFORE balancing. A non-zero bucket means the
//        deltas are mis-segmented or the aggregates are wrong — abort.
//   6. balanceTx(merged) with the MASTER/DUST wallet (adds DUST fees only) → submit.
//
// ⚠️ LIVE-VALIDATION (build brief §10): this wires midnight-js 4.0.4 + ledger-v8
// 8.0.3 against a running node+indexer+proof-server. The mechanism is already
// proven (ledger arithmetic + compiled circuit); this is the off-chain plumbing.
// Run via `settle-demo.ts` against `bun run dev` once the Midnight stack is free.

import { Transaction, TokenType } from "@midnight-ntwrk/ledger-v8";
// Prove-only contract-call builder (does NOT submit) — verified against 4.0.4 by
// measure-settle-cost.ts. NOT contract.callTx.settle(), which balances + submits.
import { createUnprovenCallTx } from "@midnight-ntwrk/midnight-js-contracts";

export interface BuyerContribution {
  /** The buyer's PROVEN, unbalanced offer transaction (UnboundTransaction stage). */
  provenOfferTx: unknown;
  /** Tickets this buyer is taking (for aggregate computation + pre-flight check). */
  tickets: bigint;
}

export interface SettlementProviders {
  /** midnight-js provider stack (findDeployedContract, proofProvider, walletProvider…). */
  providers: any;
  /** The CompiledContract: CompiledContract.make("contract-preorder", PreorderContract.Contract)
   *  .pipe(withWitnesses(witnesses), withCompiledFileAssets(managedDir)) — see deploy.ts. */
  compiledContract: any;
  contractAddress: string;
  /** Fixed price (NIGHT per ticket). Must equal the contract's on-chain `price`. */
  price: bigint;
  /** Ticket token color = tokenType(domainSep, contractAddress). */
  ticketColor: string;
}

export interface SettlementResult {
  txId: string;
  totalToken: bigint;
  totalNight: bigint;
  buyers: number;
}

/** Σ tickets and Σ NIGHT for a batch. The ledger pins these to the real buyer
 *  coins; the contract pins totalNight == price·totalToken. */
export function computeAggregates(
  buyers: BuyerContribution[],
  price: bigint,
): { totalToken: bigint; totalNight: bigint } {
  const totalToken = buyers.reduce((acc, b) => acc + b.tickets, 0n);
  return { totalToken, totalNight: price * totalToken };
}

/**
 * Build + submit one atomic settlement for a batch of buyer offers.
 * Returns the submitted tx id.
 */
export async function settleBatch(
  cfg: SettlementProviders,
  buyers: BuyerContribution[],
): Promise<SettlementResult> {
  if (buyers.length === 0) throw new Error("settleBatch: no buyer offers");

  const { totalToken, totalNight } = computeAggregates(buyers, cfg.price);

  // 2. Build the single `settle` contract call (owner-side, UNPROVEN, NOT submitted).
  //    createUnprovenCallTx returns { private: { unprovenTx } } without balancing or
  //    submitting — so we can merge buyer offers in before the master wallet balances.
  const built = await createUnprovenCallTx(cfg.providers, {
    compiledContract: cfg.compiledContract,
    circuitId: "settle",
    contractAddress: cfg.contractAddress,
    privateStateId: "preorderPrivateState",
    args: [totalToken, totalNight],
  } as any);
  const ownerUnproven = (built as any).private.unprovenTx;

  // 3. Prove the owner call → UnboundTransaction.
  let merged = await cfg.providers.proofProvider.proveTx(ownerUnproven);

  // 4. Merge the proven owner tx with every proven buyer offer (segment 0).
  for (const b of buyers) {
    merged = merged.merge(b.provenOfferTx);
  }

  // 5. PRE-FLIGHT: TICKET and NIGHT must net to 0 in segment 0 BEFORE balancing.
  assertNets(merged, cfg.ticketColor, totalToken, totalNight);

  // 6. Balance with the master/DUST wallet (adds DUST fees only) and submit.
  const finalized = await cfg.providers.walletProvider.balanceTx(merged);
  const txId = await cfg.providers.submitTx?.(finalized) ??
    await cfg.providers.publicDataProvider?.submitTx?.(finalized);

  return { txId, totalToken, totalNight, buyers: buyers.length };
}

/** Build brief §1.1 / §10 check: assert imbalances(0) == { TICKET:0, NIGHT:0 }. */
export function assertNets(
  tx: any,
  ticketColor: string,
  expectTicket: bigint,
  expectNight: bigint,
): void {
  const imb: Map<TokenType, bigint> = tx.imbalances(0);
  let ticketDelta = 0n;
  let nightDelta = 0n;
  for (const [tt, delta] of imb) {
    const t = tt as any;
    if (t.tag === "dust") continue;
    if (t.tag === "shielded" && String(t.raw).toLowerCase() === ticketColor.toLowerCase()) {
      ticketDelta += delta;
    } else if (t.tag === "shielded" && isNativeNight(t.raw)) {
      nightDelta += delta;
    }
  }
  if (ticketDelta !== 0n || nightDelta !== 0n) {
    throw new Error(
      `settleBatch pre-flight FAILED: segment-0 imbalance not zero ` +
        `(TICKET=${ticketDelta}, NIGHT=${nightDelta}). Expected both 0 ` +
        `(totalToken=${expectTicket}, totalNight=${expectNight}). ` +
        `Deltas must net within segment 0 — see build brief §1.1 / H3.`,
    );
  }
}

function isNativeNight(raw: unknown): boolean {
  return String(raw).replace(/^0x/, "").replace(/0+$/, "") === "";
}
