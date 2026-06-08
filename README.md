# midnight-preorder

An Effectstream template implementing **atomic "mint + ZSwap + deposit" preorder
settlement** on Midnight: a campaign sells `N` shielded tickets at a fixed price;
buyers pay in NIGHT; an **owner holding no NIGHT** (only DUST for fees) settles
batches of buyers in **single atomic transactions**, banking the NIGHT into the
contract. Settlement runs in batches across several blocks until `N` is reached.

> **The core claim — proven before this template was built.** "The owner needs no
> NIGHT; the buyers' NIGHT and the contract's receipt net within one transaction."
> This is falsified/confirmed at the ledger level in
> [`atomic-settlement-TEST-PLAN.md`](../../../midnight-ref-ai/atomic-settlement-TEST-PLAN.md)
> and the passing test in
> [`atomic-settlement-PROOF/`](../../../midnight-ref-ai/atomic-settlement-PROOF/)
> (H1: deltas net in segment 0; H2: owner supplies only DUST; H3: it only nets when
> both sides share a segment). The on-chain half is the real compiled `settle`
> circuit in this template (`kernel.mintShielded` + `receiveShielded` + price
> assert), which compiles to real proving/verifier keys.

## How it works

```
 buyer (NIGHT only)                 owner / operator (DUST only)          contract
 ┌────────────────┐  unbalanced     ┌──────────────────────────┐       ┌──────────────┐
 │ build offer:    │  proven offer   │ settle(totalToken,        │  one  │ mint X TOKEN │
 │  +NIGHT input   │ ───────────────▶│   totalNight) call        │  tx   │ recv V NIGHT │
 │  −TICKET out    │                 │ merge(offer₁…offerₙ)       │ ─────▶│ assert price │
 │  (self-addr)    │                 │ assert imbalances(0)==0    │       │ vault += V   │
 └────────────────┘                 │ balanceTx (master DUST)    │       └──────────────┘
                                     │ submitTx                   │
                                     └──────────────────────────┘
```

Two token balances close in **segment 0** of the one merged transaction:

| Token | `+` | `−` | closes when |
|---|---|---|---|
| **TICKET** = `tokenType(domainSep, contract)` | contract flat-mints `X` | buyers' self-addressed outputs `−Σtokenᵢ` | `X = Σtokenᵢ` |
| **NIGHT** | buyers' inputs `+Σnightᵢ` | contract vault receipt `−V` | `V = Σnightᵢ` |

The ledger forces `Σtokenᵢ = X` and `Σnightᵢ = V` (else the tx is unbalanced); the
contract asserts `V = price·X`. So every buyer provably gets exactly what they paid
for, the contract banks the NIGHT, and the owner funds nothing but DUST — or the
whole batch fails atomically. Circuit size is independent of the buyer count.

## Architecture

| Package | Role |
|---|---|
| `packages/contracts-midnight/contract-preorder` | The `PreorderSettlement` Compact contract — `settle` (mint tickets + bank NIGHT) and `redeem` (ticket→token) circuits, campaign state, NIGHT vault. Compiles to `src/managed/` with real proving keys. |
| `packages/contracts-midnight` | Midnight node/indexer/proof-server launch scripts + `deploy.ts` (price / target / ticket+token domains). |
| `packages/harness` | **The test-harness backend (the working engine + HTTP API on :3340).** Manages wallets, funds buyers from the master, builds + proves buyer offers, runs **batched** settlement + redemption via the proven guaranteed-segment construction, serves `GET /api/state`. `gate.ts` is the standalone 1-buyer proof it generalizes. |
| `packages/frontend` | The **ops dashboard** (Vite/React, :10599) — **actor-perspective tabs** (Deploy ▸ operator, Wallets ▸ buyer, Settlement ▸ operator, Redeem ▸ buyer) on the left, a **constant read-only chain-state column** on the right; actors are color-coded. Thin client over the harness API. |
| `packages/node` + `packages/database` | Sync node + DB — indexes campaign state each block (`PrimitiveTypeMidnightGeneric`); GET-only `/api/campaign`. (Indexer half; the harness reads chain state directly.) |
| `packages/batcher` | Reference owner-orchestrator modules + the block-sizing tools (`measure`, `measure-settle`). Superseded for the live flow by `packages/harness`. |
| `packages/tests` | Phase A (infra up) + Phase B (campaign indexed). |

## Prerequisites

- `bun` ≥ 1.3, `compact` CLI with the `0.30.0` toolchain (`compact update 0.30.0`).
- Midnight ZK params cached locally (the proof server uses `~/.cache/midnight/zk-params`).
- No Docker required — `launchMidnight` runs the node/indexer/proof-server as native
  `npm-midnight-*` binaries.

## Run

```bash
bun install
bun run dev   # full stack: pglite + midnight node/indexer/proof-server + deploy
              # + sync node + harness API (:3340) + dashboard (:10599)
```

`bun run dev` brings up the full local Midnight stack (node **9944**, indexer **8088**,
proof server **6300**), compiles + **deploys** the contract, starts the sync node, the
**test-harness API on :3340**, and the **dashboard on :10599**. Then **open
http://localhost:10599** and drive the whole lifecycle from the page. (`build:midnight` +
`build:pgtypes` run inside `bun run dev`; run them standalone only for CI.)

> ⚠️ **One local Midnight stack at a time.** Those ports are shared — stop any other
> running Midnight stack (e.g. another template's `bun run dev`) first, or the boot
> will fail with a port conflict.

Configure the campaign at deploy time:

```bash
PREORDER_PRICE=10 PREORDER_TARGET=100 bun run dev
```

## Using the dashboard (the full lifecycle)

Open **http://localhost:10599** after `bun run dev`. The page is split into **actor tabs**
(left, where every write happens) and a **constant read-only chain-state column** (right —
campaign progress, settlement/redemption timelines, the funder pool, per-wallet balances,
SSE event log). Each tab is one actor's view, so it can later become a standalone per-actor
page. All wallets are harness-managed test wallets — no browser wallet needed:

1. **Deploy** ▸ *operator* — set price + target and **name** the ticket / token (e.g.
   *Batata* / *Ticket-Batata*); the names are baked **on-chain** (`Opaque<"string">`) so the
   contract self-describes. Deploy the campaign contract.
2. **Wallets** ▸ *buyer* — create buyers individually or **batch** (e.g. *40 wallets,
   10–100 tickets each*); each is funded with `price × tickets` NIGHT. Funding is parallelized
   across a **dust-capable funder pool** (a genesis master + 4 secondary funders that register
   their own NIGHT for DUST so they can pay fees), so large batches fund quickly. Funders are
   shown distinctly with a DUST indicator.
3. **Settlement** ▸ *operator* — build each buyer's unbalanced ZSwap offer (NIGHT in +
   self-addressed ticket out), then merge them with one `settle` call and submit. Large batches
   are **chunked to ≤16 buyers/block**, so 40 buyers settle in ~3 blocks. Buyers receive tickets;
   the contract banks the NIGHT; the operator pays only DUST.
4. **Redeem** ▸ *buyer* — once the campaign is `COMPLETE`, swap tickets → tokens 1:1 (`redeem`,
   the same atomic construction).

Scriptable directly too: `POST /api/deploy` (`{price?, target?, ticketName?, tokenName?}`),
`/api/wallets/batch`, `/api/offers/build`, `/api/settle`, `/api/redeem`, `GET /api/state`
(port 3340).

### How the atomic settlement is built (the load-bearing detail)

The owner's `settle` call and the buyers' offers must net in **one segment**. The documented
midnight-js path (`contract.callTx.settle` / `createUnprovenCallTx`) puts the call's mint in
a *random fallible segment* while its receipt sits in segment 0 — they don't reconcile and
the node rejects it (`EffectsCheckFailure`), exactly the **H3 split the ledger proof predicted**.
The harness fixes this by re-assembling the call **guaranteed-only** (low-level
`ContractCallPrototype` + `Transaction.fromParts`, transcript forced into segment 0),
co-located with the buyer legs — the JS mirror of the Rust proof. `packages/harness/gate.ts`
(heavily commented) is the standalone 1-buyer proof; `packages/harness/src/` generalizes it.

## Batch sizing — how many buyers per block, how many blocks for N

A settlement tx fits only a few dozen ZSwap proofs, so `N` tickets settle across
several batches/blocks. **Measured** (`bun run --filter @midnight-preorder/batcher measure`):
the binding limit is `block_usage` (200,000/block) → **38 ZSwap proofs/block ≈ 18 buyer
in+out pairs per settlement**. See [`docs/SIZING.md`](docs/SIZING.md) for the method
(real cost model, offline-faithful), the recommended `BATCH_SIZE = 16`, and
`X = ceil(buyers / BATCH_SIZE)`.

## API (GET-only)

| Endpoint | Returns |
|---|---|
| `GET /api/campaign` | Current campaign (price, target, tickets minted, NIGHT received, status). |
| `GET /api/campaigns` | All indexed campaigns. |
| `GET /api/settlements` | Batch-settlement history (the "X blocks" progress). |
| `GET /api/midnight/config` | Contract address + indexer/proof-server URIs for a browser buyer flow. |
| `GET /api/events` | SSE stream of settlement / campaign-complete events. |

## Status

- ✅ **Proven (ledger)** — falsification test (H1/H2/H3) passes (`atomic-settlement-PROOF/`).
- ✅ **Compiled** — `settle` + `redeem` circuits + the campaign's on-chain `ticketName`/`tokenName`
  (`Opaque<"string">`) compile on Compact 0.30.0 with real proving keys.
- ✅ **Live end-to-end** — against `bun run dev`: a **named** campaign deploys (`Ticket-Batata` /
  `Batata`, decoded straight off the ledger) → buyers funded via the parallel funder pool → offers
  → **settlement applies on-chain in one block** (`ticketsMinted 0→40`, NIGHT banked `0→400`, vault
  `400`, status `complete`) → **redemption applies** (40 tickets → 40 tokens). Driven via the
  dashboard / harness API.
- ✅ **Named + self-describing** — the ticket/token names live on the contract ledger and surface
  through both the harness `/api/state` and the sync-node `/api/campaign`.
- ✅ **Parallel funder pool** — a genesis master + 4 secondary funders each register their own
  unshielded NIGHT for DUST generation, so all five can pay fees and fund buyers concurrently
  (verified: `hasDust=true` for master + `f1`–`f4`).
- ✅ **Builds + boots** — `bun install`, `build:midnight`, `build:pgtypes`, the frontend
  `vite build` + `tsc --noEmit`, `bun run test` (Phase A/B), and the full `bun run dev` (all
  processes up) green.
- ✅ **Sized** — measured ceiling **18 buyer pairs / block** (`docs/SIZING.md`); batches chunk to 16.

## Next steps

- **`refund` circuit** — return NIGHT to buyers on a failed/expired campaign (build brief §10).
- **Surface redemption/token state in the sync-node DB** — the node indexes the core campaign
  fields; `ticketsRedeemed`/token balances are read live by the harness but not yet written to
  the `campaign` table.
- **Mainnet** — add `*.mainnet.ts` configs with env-sourced secrets.
