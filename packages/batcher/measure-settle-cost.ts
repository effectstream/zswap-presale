// ─────────────────────────────────────────────────────────────────────────────
// Measure the block_usage cost of the PreorderSettlement `settle(...)` proof.
//
//   bun run packages/batcher/measure-settle-cost.ts
//
// Connects to the LOCAL Midnight dev stack, builds + PROVES the deployed
// contract's `settle(30n, 300n)` circuit call WITHOUT submitting it (a lone
// settle is unbalanced and would be rejected on submit), then prints the proven
// transaction's cost.
//
// WHY: we need the proven settle contract-call's `block_usage` so we can compute
// how many buyer ZSwap in/out pairs fit alongside it in one block
// (block_usage budget = 200_000; each native ZSwap proof ≈ 5_150 block_usage).
//
// API path (midnight-js-contracts 4.0.4):
//   - findDeployedContract(providers, { compiledContract, contractAddress,
//       privateStateId, initialPrivateState }) → FoundContract.
//     NB: the `contract.callTx.<circuit>()` path BALANCES + SUBMITS
//     (createCircuitCallTxInterface → submitCallTx, index.mjs:1499-1511), which
//     we explicitly do NOT want for a lone settle.
//   - createUnprovenCallTx(providers, { compiledContract, circuitId, contractAddress,
//       privateStateId, args }) → UnsubmittedCallTxData (index.mjs:1029). This is
//       the prove-only / unsubmitted path: it does NOT balance or submit.
//       The unproven ledger tx is exposed at `.private.unprovenTx`
//       (tx-model.d.ts: UnsubmittedCallTxData.private.unprovenTx: UnprovenTransaction).
//   - providers.proofProvider.proveTx(unprovenTx) → UnboundTransaction
//       (proof-provider.d.ts:25). UnboundTransaction = ledger-v8 Transaction<…>,
//       which has .cost(params) → SyntheticCost {blockUsage, bytesWritten, …}
//       (ledger-v8.d.ts:2312, 1290/1294) and .serialize() (ledger-v8.d.ts:2291).

// IMPORTANT: WASM init for the on-chain runtime MUST be the first import.
import "@midnight-ntwrk/onchain-runtime-v3";

import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { setNetworkId } from "@midnight-ntwrk/midnight-js-network-id";
import { LedgerParameters } from "@midnight-ntwrk/ledger-v8";
import {
  CompiledContract,
} from "@midnight-ntwrk/compact-js";
import {
  findDeployedContract,
  createUnprovenCallTx,
} from "@midnight-ntwrk/midnight-js-contracts";

import {
  buildWalletAndWaitForFunds,
  configureMidnightNodeProviders,
  midnightNetworkConfig,
} from "@effectstream/midnight-contracts";

import { PreorderContract, witnesses } from "@midnight-preorder/contract-preorder";

// ── 1. Storage password + network id ──
// configureMidnightNodeProviders' LevelDB private-state provider reads this.
process.env.MIDNIGHT_STORAGE_PASSWORD =
  process.env.MIDNIGHT_STORAGE_PASSWORD ?? "YourPasswordMy1!";

const NETWORK_ID = "undeployed";
setNetworkId(NETWORK_ID);

// Repo paths (this file lives in .../packages/batcher).
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE_ROOT = path.resolve(__dirname, "..", "..");

// Deployed contract address.
const CONTRACT_ADDRESS_FILE = path.join(
  TEMPLATE_ROOT,
  "packages",
  "contracts-midnight",
  "contract-preorder.undeployed.json",
);
const { contractAddress } = JSON.parse(
  readFileSync(CONTRACT_ADDRESS_FILE, "utf8"),
) as { contractAddress: string };

// zkConfigPath = the `managed` dir that contains contract/, keys/, zkir/ (NodeZkConfigProvider root).
const MANAGED_DIR = path.join(
  TEMPLATE_ROOT,
  "packages",
  "contracts-midnight",
  "contract-preorder",
  "src",
  "managed",
);

// Resolved local endpoints (node/indexer/proof-server) from the shared config.
const resolvedNetworkUrls = {
  indexer: midnightNetworkConfig.indexer,
  indexerWS: midnightNetworkConfig.indexerWS,
  node: midnightNetworkConfig.node,
  proofServer: midnightNetworkConfig.proofServer,
};

// Settle aggregates we want to price: settle(totalToken=30, totalNight=300).
const TOTAL_TOKEN = 30n;
const TOTAL_NIGHT = 300n;

const PRIVATE_STATE_ID = "preorderPrivateState";

async function main(): Promise<void> {
  console.log("── measure settle proof cost ───────────────────────────────");
  console.log("network id     :", NETWORK_ID);
  console.log("node           :", resolvedNetworkUrls.node);
  console.log("indexer        :", resolvedNetworkUrls.indexer);
  console.log("proof server   :", resolvedNetworkUrls.proofServer);
  console.log("contract addr  :", contractAddress);
  console.log("managed dir    :", MANAGED_DIR);
  console.log("settle args    :", `totalToken=${TOTAL_TOKEN}, totalNight=${TOTAL_NIGHT}`);

  // ── 2. Build wallet (genesis seed funds the local wallet) ──
  console.log("\nBuilding wallet (genesis seed)…");
  const walletResult = await buildWalletAndWaitForFunds(
    resolvedNetworkUrls,
    midnightNetworkConfig.walletSeed,
    NETWORK_ID as never,
  );

  try {
    const {
      wallet,
      zswapSecretKeys,
      walletZswapSecretKeys,
      dustSecretKey,
      walletDustSecretKey,
      unshieldedKeystore,
    } = walletResult;

    // ── 3. Configure providers ──
    // Use a dedicated private-state store name so we don't collide with the
    // deploy/batcher LevelDB locks.
    console.log("Configuring providers…");
    const providers = configureMidnightNodeProviders(
      wallet,
      zswapSecretKeys,
      walletZswapSecretKeys,
      dustSecretKey,
      walletDustSecretKey,
      resolvedNetworkUrls,
      "preorder-measure-settle-cost",
      MANAGED_DIR,
      unshieldedKeystore,
    );

    // ── 4. Build the CompiledContract (same shape as deploy.ts) ──
    const compiledContract = CompiledContract.make(
      "contract-preorder",
      PreorderContract.Contract,
    ).pipe(
      CompiledContract.withWitnesses(witnesses as never),
      CompiledContract.withCompiledFileAssets(MANAGED_DIR),
    );

    // ── 5. findDeployedContract ──
    // Hydrates local private state for the contract address. Required so the
    // unproven call has the right private/public state context.
    console.log("Finding deployed contract…");
    await findDeployedContract(providers as never, {
      compiledContract: compiledContract as never,
      contractAddress,
      privateStateId: PRIVATE_STATE_ID,
      initialPrivateState: {} as never,
    } as never);

    // ── 6. Build the UNPROVEN settle(...) call (no balance, no submit) ──
    // createUnprovenCallTx returns UnsubmittedCallTxData; the unproven ledger
    // transaction is at `.private.unprovenTx`.
    console.log("Building UNPROVEN settle call (not submitting)…");
    const unsubmitted = await createUnprovenCallTx(
      providers as never,
      {
        compiledContract: compiledContract as never,
        circuitId: "settle",
        contractAddress,
        privateStateId: PRIVATE_STATE_ID,
        args: [TOTAL_TOKEN, TOTAL_NIGHT],
      } as never,
    );

    const unprovenTx = (unsubmitted as { private: { unprovenTx: unknown } })
      .private.unprovenTx;

    // ── 7. PROVE it via the proof server (no DUST/NIGHT needed — proving only) ──
    console.log("Proving via proof server (this can take a while)…");
    const proven = await providers.proofProvider.proveTx(unprovenTx as never);

    // ── 8. Cost + serialized size ──
    const params = LedgerParameters.initialParameters();
    const c = proven.cost(params);
    const serialized = proven.serialize().length;

    console.log(
      "\nSETTLE_CALL blockUsage=",
      c.blockUsage,
      "bytesWritten=",
      c.bytesWritten,
      "serialized=",
      serialized,
    );

    // Convenience: how many native ZSwap proofs (≈5_150 block_usage each) fit
    // alongside this settle call in one block (budget 200_000).
    const ZSWAP_PROOF_BLOCK_USAGE = 5_150;
    const BLOCK_BUDGET = 200_000;
    const remaining = BLOCK_BUDGET - Number(c.blockUsage);
    const proofsAlongside = Math.floor(remaining / ZSWAP_PROOF_BLOCK_USAGE);
    console.log(
      `\nblock_usage budget           : ${BLOCK_BUDGET}`,
      `\nsettle call block_usage      : ${c.blockUsage}`,
      `\nremaining for ZSwap proofs   : ${remaining}`,
      `\nZSwap proofs alongside (~${ZSWAP_PROOF_BLOCK_USAGE}/ea): ${proofsAlongside}`,
      `\nbuyer in+out PAIRS alongside : ${Math.floor(proofsAlongside / 2)} (2 proofs/buyer)`,
    );
    console.log("────────────────────────────────────────────────────────────");
  } finally {
    try {
      await walletResult.wallet.stop();
    } catch {
      // ignore close errors
    }
  }
}

main()
  .then(() => {
    // The wallet keeps the event loop alive; force exit.
    process.exit(0);
  })
  .catch((err) => {
    console.error("measure-settle-cost FAILED:", err);
    process.exit(1);
  });
