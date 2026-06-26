# Findings: browser-extension wallets cannot produce an unbound, mergeable shielded offer

**Audience:** Midnight wallet / dapp-connector developers.
**Context:** a gated presale dApp where buyers pay **shielded** tokens (USDMx) and an
operator settles all buyers atomically at a 90% threshold. Works with the seed-based
wallet; **blocked** for browser-extension wallets (Lace) via `@midnight-ntwrk/dapp-connector-api@4.0.1`.
**Date:** 2026-06-26. All citations are to the read-only reference at `midnight-reference-mainnet/`.

---

## 1. The mechanism we need

Our settlement merges many buyers into ONE atomic transaction:

1. Each buyer builds an **unbalanced** offer: a shielded **input** spending `price·tokens` USDMx
   plus a self-addressed shielded **output** for `tokens` of the sold token — **no contract call**.
   On its own it is unbalanced; it only nets when merged with the contract call.
2. The buyer **proves** it and hands the operator the serialized **proven, UNBOUND**
   (`PreBinding`) bytes.
3. The operator builds the gated `exchange` contract call (it holds the intermediary secret),
   proves it, and **merges** every buyer offer in. The merge is legal because only the operator's
   tx carries a contract interaction (ledger rule below). The combined tx nets to 0 **in segment 0**,
   is bound once, gets DUST from a sponsor, and is submitted.

With the **seed wallet** this is straightforward — it exposes `zswapSecretKeys`, so the dApp does
`localState.spend(zswapSecretKeys, coin, 0)` → a guaranteed-segment (segment 0) `ZswapOffer` →
`Transaction.fromParts(networkId, buyerLegs, undefined, undefined)` → `proveTx` → a
`Transaction<SignatureEnabled, Proof, PreBinding>` serialized for the operator. That round-trips via
`Transaction.deserialize("signature","proof","pre-binding", …)`.

## 2. Why it is impossible through the dapp-connector

The extension exposes **only** `ConnectedAPI` (`@effectstream/wallets`: `MidnightApi = ConnectedAPI`).
Every coin-producing method on it returns a **bound** (`Binding` / `pedersen-schnorr`) transaction,
and none can produce an *unbalanced, guaranteed-segment* offer:

- **`balanceUnsealedTransaction` / `balanceSealedTransaction` / `makeTransfer`** return a tx "ready for
  submission" — i.e. **bound**. The reference dApp confirms it deserializes the result as **bound**:
  `midnight-wallet-dapp/src/lib/walletAdapter.ts:67-107` →
  `Transaction.deserialize('signature','proof','binding', resultBytes)`. They also *balance to zero*,
  so they cannot express an intentionally-unbalanced offer.
- **`makeIntent(desiredInputs, desiredOutputs, {intentId, payFees})`** is the swap-init primitive, but:
  - It returns a **bound** tx. Empirically, posting its output to our operator failed with:
    `expected header tag 'midnight:transaction[v9](signature[v1],proof,embedded-fr[v1]):', got
    'midnight:transaction[v9](signature[v1],proof,pedersen-schnorr[…'` — i.e. `pedersen-schnorr`
    (`Binding`) where we need `embedded-fr` (`PreBinding`).
  - It places legs in a **fallible intent segment (`intentId` ≥ 1)**, never the **guaranteed segment 0**.
    Per `midnight-ledger/spec/intents-transactions.md:172-177`, balancing is **per-segment** and does
    **not** net across segments — so a makeIntent offer cannot net against our segment-0 contract call.
  - Its documented completion is `balanceSealedTransaction` by a *counterparty wallet*
    (`dapp-connector-api/README.md:237-269`), not a backend merge of an unbound offer.
- **`getProvingProvider(keyMaterialProvider)`** gives the low-level `prove(preimage, keyLocation,
  overwriteBindingInput?)`, but to build the buyer's **input** preimage we still need `localState.spend`,
  which needs `zswapSecretKeys` — never exposed.

### The crux
The wallet SDK already builds the exact artifact we need internally — an **`UnboundTransactionRecipe`**
holding `Transaction<SignatureEnabled, Proof, PreBinding>` (`midnight-wallet/packages/facade/src/index.ts:79-85`;
`UnboundTransaction` defined at `packages/capabilities/src/proving/provingService.ts:32`). `.bind()` is
called **only** in `finalizeRecipe` (`facade/src/index.ts:572-596`). **The connector boundary binds it on
the way out**, and there is no option to skip that or to emit a guaranteed-segment unbalanced offer.

Note the ledger does **not** forbid merging bound txs — `Transaction.merge` only throws "if both
transactions have contract interactions, or they spend the same coins"
(`midnight-ledger/ledger-wasm/ledger-v8.template.d.ts:1188-1199`). The blocker is **(a)** binding being
forced at the connector boundary combined with **(b)** `makeIntent` using a non-zero segment, so the
buyer's legs neither stay mergeable-at-our-stage nor net in segment 0.

## 3. What we are asking for

A connector capability to obtain a **proven, UNBOUND (`PreBinding`) offer in the GUARANTEED segment (0)**
that a third party can merge — i.e. expose what the SDK already produces. Any one of these would unblock us:

1. **`balanceUnsealedTransaction(tx, { payFees, bind: false })`** that returns the `PreBinding` recipe
   (the existing `UnboundTransactionRecipe`) instead of binding — letting the dApp pass a contract-free
   "I spend X, I receive Y" partial and get back the proven unbound offer.
2. A dedicated **`makeOffer(inputs, outputs, { segment: 0, bind: false })`** that emits a proven,
   guaranteed-segment, unbalanced `ZswapOffer`/`Transaction<…,PreBinding>` for off-chain merging
   (the seed-wallet `localState.spend` + `fromParts` equivalent, without exposing keys).
3. Allow **`makeIntent`** to target the guaranteed segment **and** return `PreBinding` (`bind:false`),
   so its output can be merged into a counterparty's segment-0 contract call.

Without one of these, **off-chain order/merge settlement is impossible with extension wallets** — only
flows where the wallet builds a fully self-contained, bound, balanced transaction work.

## 4. What works today (for reference)

Self-contained mints work end-to-end on Preview via Lace, because the dApp builds + proves them itself
(unbound) and routes to a DUST-sponsoring batcher — no wallet balancing step. Anything requiring the
**buyer's own shielded input** forces the wallet to balance → bind → and is no longer mergeable.

## 5. Our workaround (no wallet change required)

Move the buyer's payment **on-chain**: add a `commit(tokens)` circuit to the presale contract that
**receives** the buyer's shielded USDMx into the contract (escrow). This is the *canonical* connector
pattern for "user pays into a contract" — build the unbalanced call, `balanceUnsealedTransaction` (the
wallet adds the USDMx input + DUST + binds), `submitTransaction`
(`midnight-wallet-dapp/src/App.tsx:187-212`, `walletAdapter.ts`). The operator then settles at the 90%
threshold by minting the sold token to committed buyers from escrowed funds, and refunds on cancel. This
trades the elegant off-chain merge for an on-chain escrow, but is fully supported by extension wallets today.
