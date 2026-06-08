# Batch sizing — max ZSwaps per block, and X blocks to complete N tickets

A single atomic settlement transaction must fit in **one block**, so it holds only
a few dozen ZSwap proofs. A campaign for `N` tickets therefore settles in **several
batches across several blocks**, not one giant tx. The numbers below are **measured**
against Midnight's real cost model (not estimated) — see "How this was measured".

## Measured result (this experiment)

Run it yourself: `bun run --filter @midnight-preorder/batcher measure`
(offline — no node/proof-server needed; uses the real cost model + real proof sizes).

| Metric | Value |
|---|---|
| **Binding limit** | `block_usage` = **200,000 / block** |
| block_usage per ZSwap proof (input or output) | **~5,150** |
| Max ZSwap proofs per block (no contract call) | 38 (39 → 200,791 > 200,000 → rejected) |
| `settle` contract-call cost (measured, proven on the proof server) | **11,032** block_usage (circuit proof + vault output) |
| **Max buyer in+out pairs per settlement tx (with the settle call)** | **18** (19 → 206,770 > 200,000 → rejected) |
| Serialized tx bytes at the ceiling | ~191 KiB (well under the 1 MiB byte limit) |

The buyer ceiling **18 is measured, not estimated**: the `settle` call's 11,032 block_usage
was obtained by proving the real call on the proof server (`measure-settle-cost.ts`), and the
per-proof cost + raw ceiling come from the real cost model (`measure-block-ceiling.ts`).

The 1 MiB per-tx **byte** limit and the `bytes_written` (50,000) limit are **NOT**
binding — at 38 proofs the tx is ~191 KiB and `bytes_written` is 2,432. `block_usage`
is hit first, at ~5,144 units/proof. (The earlier "~24" figure in this doc was a
conservative pre-measurement estimate; the measured proof ceiling is 38.)

## How this was measured (and why it's the true ceiling, not an estimate)

The node rejects an over-budget block with `FeeCalculationError::BlockLimitExceeded`
(`ledger/src/structure.rs:1816`). The ledger-v8 WASM reproduces this exactly offline:

```ts
const proven = buildOutputsTx(n).mockProve();        // proof-SIZE-accurate, no proof server
params.normalizeFullness(proven.cost(params));        // throws "exceeded block limits" — the
                                                       // same point the live node rejects
```

`mockProve()` produces proofs of the real size (`INPUT_PROOF_SIZE` ==
`OUTPUT_PROOF_SIZE` == 4,832 B, `zswap/src/structure.rs:629`), and `normalizeFullness`
is the JS mirror of the node's block-limit check. So `n = 39` failing offline ⇒ a live
submission of 39 ZSwap proofs is rejected at the identical point. A buyer's NIGHT
**input** and ticket **output** are the same proof size, so an output-only tx is a
faithful proxy for the per-block **proof** count.

## From proofs to buyers

A settlement tx contains: the **settle contract call** (measured at 11,032 block_usage —
its circuit proof + the contract's `receiveShielded` vault output), plus per buyer
**1 NIGHT input + 1 ticket output** (2 proofs ≈ 10,300 block_usage). block_usage is
additive over proofs (verified linear), so:

```
buyers_max = floor((200,000 − 11,032) / (2 × 5,150)) = floor(188,968 / 10,300) = 18
  18 buyers → 11,032 + 36×5,150 = 196,432  ✓ fits
  19 buyers → 11,032 + 38×5,150 = 206,732  ✗ exceeds 200,000
```

**Measured hard ceiling: 18 buyer pairs + the settle call per block.** Reproduce with
`bun run --filter @midnight-preorder/batcher measure-settle` (proves the real call on the
proof server) + `… measure` (the per-proof cost).

**Recommended default: `BATCH_SIZE = 16` buyers/tx** — just under the measured 18, leaving
headroom for NIGHT **change outputs** (a buyer whose coin exceeds their spend adds a 3rd
proof) and DUST-balancing inputs.

## X blocks to complete N tickets

Batches are independent atomic txs, one per block (consecutive blocks). With
`B = 16` buyers/batch:

```
buyers_total = number of distinct buyer offers collected (each wants tᵢ tickets, Σtᵢ = N)
X (blocks)   = ceil(buyers_total / B)
```

The gate is **buyer count, not ticket count**: 16 buyers each wanting 50 tickets settle
800 tickets in one block; 16 buyers each wanting 1 ticket settle 16. So `N` alone
doesn't fix `X` — the **offer count** does.

### Worked examples (B = 16)

| N tickets | avg tickets/buyer | buyers_total | X (blocks) |
|---:|---:|---:|---:|
| 100 | 10 | 10 | **1** |
| 1,000 | 10 | 100 | **7** |
| 1,000 | 1 | 1,000 | **63** |
| 10,000 | 25 | 400 | **25** |

## How the contract enforces the campaign across batches

Each `settle` call advances on-chain `ticketsMinted` and asserts it never exceeds
`targetTickets` (no oversell). When `ticketsMinted == targetTickets`, `status` flips to
`complete`. So the campaign completes correctly however the `N` tickets are split across
the `X` batches/blocks — the chain is the authority; the operator just sequences batches.

## Over-collection (race mitigation)

A buyer can spend their offered NIGHT before their batch settles (stale nullifier → that
offer drops). Collect **more than N** worth of offers so drops don't sink the campaign,
and re-validate offers just before each batch. See the build brief §6 (TTL/liveness) and
`preorder-marketplace-tx-mechanism.md` §10.4.
