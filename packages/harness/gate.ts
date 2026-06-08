/**
 * gate.ts — the make-or-break integration test for the PreorderSettlement mechanism.
 *
 * Proves a FULL 1-buyer atomic settlement against the local Midnight dev stack and
 * verifies it APPLIES on-chain.
 *
 * The mechanism:
 *   A contract sells TICKETS for NIGHT. A buyer (holds only NIGHT) builds an
 *   UNBALANCED ZSwap offer (NIGHT input + self-addressed TICKET output). An owner
 *   with NO NIGHT calls settle(totalToken, totalNight) which flat-mints the tickets
 *   + banks the NIGHT. The owner's settle call is MERGED with the buyer's offer into
 *   ONE tx; the master/DUST wallet balances + submits. Result: buyer holds tickets,
 *   contract holds NIGHT — atomically.
 *
 * Campaign params (must satisfy the on-chain asserts in settle):
 *   price = 10 NIGHT/ticket, targetTickets = 100.
 *   1 buyer wants 5 tickets  →  totalToken = 5, totalNight = 10 * 5 = 50.
 *
 * Run:  bun run packages/harness/gate.ts
 */

// MUST be the first import line (initializes the onchain runtime WASM).
import "@midnight-ntwrk/onchain-runtime-v3";

// Storage password + network id MUST be set before anything touches the SDK.
process.env.MIDNIGHT_STORAGE_PASSWORD ??= "YourPasswordMy1!";
import { setNetworkId, NetworkId } from "@midnight-ntwrk/midnight-js-network-id";
setNetworkId("undeployed");

// graphql-ws rejects an internal "throwOnClose" promise with a {type:'close'} reason
// when a subscription's socket closes normally (code 1000). In Bun an unhandled
// rejection crashes the process — swallow ONLY those benign close events so a real
// PASS/FAIL exit code is not clobbered by wallet teardown noise.
process.on("unhandledRejection", (reason: unknown) => {
  if (reason && typeof reason === "object" && "type" in reason && (reason as any).type === "close") return;
  console.error("Unhandled rejection:", reason);
  process.exit(1);
});

import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import * as Rx from "rxjs";

import {
  buildWalletFacade,
  configureMidnightNodeProviders,
  getInitialShieldedState,
  midnightNetworkConfig,
  type WalletResult,
} from "@effectstream/midnight-contracts";

import {
  shieldedToken,
  createShieldedCoinInfo,
  rawTokenType,
  ZswapOutput,
  ZswapOffer,
  ContractCallPrototype,
  ContractState as LedgerContractState,
  Intent,
  Transaction,
  communicationCommitmentRandomness,
  type RawTokenType,
  type QualifiedShieldedCoinInfo,
  type TokenType,
  type UnprovenInput,
  type UnprovenOutput,
  type UnprovenOffer,
} from "@midnight-ntwrk/ledger-v8";

import { CompiledContract } from "@midnight-ntwrk/compact-js";
import { createUnprovenCallTx } from "@midnight-ntwrk/midnight-js-contracts";
// Direct node submission via a raw Substrate ApiPromise. We submit the proven tx through
// the `midnight.sendMnTransaction` extrinsic ourselves (rather than wallet.submitTransaction)
// so a rejection surfaces the node's ACTUAL reason — the facade/node-client wrappers map
// every failure to a detail-less "Transaction submission error" (their Effect FiberFailure
// strips the cause).
import { ApiPromise, WsProvider } from "@polkadot/api";

import { PreorderContract, witnesses } from "@midnight-preorder/contract-preorder";

// ────────────────────────────────────────────────────────────────────────────
// Constants
// ────────────────────────────────────────────────────────────────────────────

const HERE = path.dirname(fileURLToPath(import.meta.url));
// packages/harness → packages/contracts-midnight/...
const CONTRACTS_MIDNIGHT = path.resolve(HERE, "../contracts-midnight");
const ADDRESS_JSON = path.join(CONTRACTS_MIDNIGHT, "contract-preorder.undeployed.json");
const MANAGED_DIR = path.join(CONTRACTS_MIDNIGHT, "contract-preorder/src/managed");

// Campaign parameters — see the on-chain asserts in preorder.compact.
const PRICE = 10n;                 // NIGHT per ticket (deployed value)
const TOTAL_TOKEN = 5n;            // tickets this 1 buyer wants
const TOTAL_NIGHT = PRICE * TOTAL_TOKEN; // = 50n
const SEGMENT = 0;                 // everything nets in the guaranteed segment

// PREORDER_DOMAIN at deploy was "07".repeat(32) → 32 bytes of 0x07.
const DOMAIN_SEP = new Uint8Array(32).fill(0x07);

const PRIVATE_STATE_ID = "preorderPrivateState";      // privateStateId used at deploy
const PRIVATE_STATE_STORE = "preorder-private-state"; // privateStateStoreName used at deploy

const CAMPAIGN_API = "http://127.0.0.1:9999/api/campaign";
const VERIFY_TIMEOUT_MS = 120_000;

// Master/operator seed (genesis-funded on the undeployed local net): 0x00..01.
const MASTER_SEED = midnightNetworkConfig.walletSeed;
// A FRESH, RANDOM buyer seed each run so the buyer always starts EMPTY — re-running
// the gate against a long-lived dev chain must not inherit orphan coins from a prior
// run. Override with BUYER_SEED to reuse a specific wallet.
const BUYER_SEED =
  process.env.BUYER_SEED ??
  Array.from(crypto.getRandomValues(new Uint8Array(32)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

// Midnight runtime "Custom error: N" codes for a rejected transaction, mapped from
// MalformedError (midnight-node ledger/src/versions/common/types.rs). Used to make a
// `1010: Invalid Transaction: Custom error: N` node rejection self-explanatory.
const MALFORMED_ERROR_CODES: Record<number, string> = {
  177: "IntentSegmentIdCollision (two intents at the same segment id)",
  178: "IntentAtGuaranteedSegmentId (an intent was placed at the guaranteed segment 0)",
  182: "TransactionApplicationError",
  183: "BalanceCheckOutOfBounds",
  184: "BalanceCheckConversionFailure",
  185: "PedersenCheckFailure (declared coins not cryptographically backed)",
  186: "EffectsCheckFailure (contract Effects — shielded_mints/receives — do not reconcile with the tx's ZSwap parts; typically the contract call's mint+receipt are NOT co-located in one segment with the buyer offers)",
  187: "DisjointCheckFailure",
  188: "SequencingCheckFailure",
};

function decodeNodeRejection(message: string): string | undefined {
  const m = message.match(/Custom error:\s*(\d+)/);
  if (!m) return undefined;
  const code = Number(m[1]);
  return `Custom error ${code} = ${MALFORMED_ERROR_CODES[code] ?? "unmapped MalformedError variant"}`;
}

// ────────────────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────────────────

const log = (stage: string, msg: string, ...rest: unknown[]) =>
  console.log(`${stage} ${msg}`, ...rest);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function bigintJson(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
}

const networkUrls = {
  id: "undeployed",
  indexer: midnightNetworkConfig.indexer,
  indexerWS: midnightNetworkConfig.indexerWS,
  node: midnightNetworkConfig.node,
  proofServer: midnightNetworkConfig.proofServer,
} as const;

/** Read state.shielded.balances[NIGHT] for a facade wallet. */
async function readNightBalance(wallet: WalletResult["wallet"], nightColor: RawTokenType): Promise<bigint> {
  const state: any = await Rx.firstValueFrom(wallet.state());
  const balances = state?.shielded?.balances ?? {};
  return (balances[nightColor] as bigint) ?? 0n;
}

/**
 * Wait until the shielded wallet is STRICTLY synced to the chain tip. Coin selection
 * (and thus tx building/submission) is only reliable once the wallet has seen every
 * relevant block — otherwise it may try to spend a coin the chain already considers
 * spent/pending, and the node rejects the submission.
 */
async function waitForShieldedSync(label: string, wallet: WalletResult["wallet"], timeoutMs = 600_000): Promise<void> {
  const start = Date.now();
  await Rx.firstValueFrom(
    wallet.state().pipe(
      Rx.filter((s: any) => s?.shielded?.state?.progress?.isStrictlyComplete?.() === true),
      Rx.timeout({ each: timeoutMs, with: () => Rx.throwError(() => new Error(`${label} shielded sync timeout`)) }),
    ),
  );
  log(label, `shielded wallet strictly synced (${((Date.now() - start) / 1000).toFixed(0)}s)`);
}

/** Read the master/operator DUST balance (needed to pay fees). */
async function readDustBalance(wallet: WalletResult["wallet"]): Promise<bigint> {
  const state: any = await Rx.firstValueFrom(wallet.state());
  const now = new Date();
  try {
    return (state?.dust?.walletBalance?.(now) ?? state?.dust?.balance?.(now) ?? 0n) as bigint;
  } catch {
    return 0n;
  }
}

/** Poll a wallet until its shielded NIGHT balance reaches `want`. */
async function waitForShieldedNight(
  label: string,
  wallet: WalletResult["wallet"],
  nightColor: RawTokenType,
  want: bigint,
  timeoutMs = 600_000,
): Promise<void> {
  const start = Date.now();
  let last = -1n;
  while (Date.now() - start < timeoutMs) {
    const bal = await readNightBalance(wallet, nightColor);
    if (bal !== last) {
      log(label, `NIGHT balance = ${bal} (want >= ${want})`);
      last = bal;
    }
    if (bal >= want) return;
    await sleep(2_000);
  }
  throw new Error(`Timed out waiting for ${label} NIGHT balance to reach ${want} (last=${last})`);
}

/** Poll a wallet until it has any positive DUST (so it can pay fees). */
async function waitForDust(label: string, wallet: WalletResult["wallet"], timeoutMs = 600_000): Promise<bigint> {
  const start = Date.now();
  let last = -1n;
  while (Date.now() - start < timeoutMs) {
    const bal = await readDustBalance(wallet);
    if (bal !== last) {
      log(label, `DUST balance = ${bal}`);
      last = bal;
    }
    if (bal > 0n) return bal;
    await sleep(2_000);
  }
  throw new Error(`Timed out waiting for ${label} DUST balance > 0 (last=${last})`);
}

/** Find a single available NIGHT coin in the buyer's wallet worth exactly `want`. */
async function findBuyerNightCoin(
  wallet: WalletResult["wallet"],
  nightColor: RawTokenType,
  want: bigint,
): Promise<{ localState: any; coin: QualifiedShieldedCoinInfo }> {
  const state: any = await Rx.firstValueFrom(wallet.state());
  const localState = state?.shielded?.state?.state; // CoreWallet.state → ZswapLocalState
  if (!localState) throw new Error("Could not read buyer ZswapLocalState (state.shielded.state.state)");
  const available: ReadonlyArray<{ coin: QualifiedShieldedCoinInfo }> =
    state?.shielded?.availableCoins ?? [];
  const nightCoins = available.filter((c) => c.coin.type === nightColor);
  log("[buyer]", `available NIGHT coins: ${nightCoins.map((c) => c.coin.value).join(", ") || "(none)"}`);
  // Prefer an exact-value coin; otherwise the largest (the offer only needs >= want,
  // but settle requires Σ NIGHT inputs == totalNight, so we MUST spend exactly `want`).
  const exact = nightCoins.find((c) => c.coin.value === want);
  if (!exact) {
    throw new Error(
      `No NIGHT coin worth exactly ${want} found in buyer wallet. ` +
        `The ZSwap input must equal totalNight (the funding transfer must produce one ${want}-NIGHT coin).`,
    );
  }
  return { localState, coin: exact.coin };
}

/** Read ticketsMinted / status from the on-chain contract state via the indexer. */
async function readOnChainCampaign(
  providers: any,
  contractAddress: string,
): Promise<{ ticketsMinted: bigint; nightReceived: bigint; settlements: bigint; status: number; vaultValue: bigint } | null> {
  const cs = await providers.publicDataProvider.queryContractState(contractAddress);
  if (!cs) return null;
  // PreorderContract.ledger(state) decodes the Compact ledger; it accepts a
  // StateValue | ChargedState. ContractState.data is the ChargedState.
  const led = (PreorderContract as any).ledger(cs.data);
  return {
    ticketsMinted: led.ticketsMinted as bigint,
    nightReceived: led.nightReceived as bigint,
    settlements: led.settlements as bigint,
    status: led.status as number,
    vaultValue: (led.nightVault?.value as bigint) ?? 0n,
  };
}

async function fetchCampaignApi(): Promise<any | null> {
  try {
    const res = await fetch(CAMPAIGN_API, { signal: AbortSignal.timeout(3_000) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Main
// ────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  let masterWallet: WalletResult | null = null;
  let buyerWallet: WalletResult | null = null;

  try {
    // ── [0/8] Load contract address + derive colors ──────────────────────────
    const { contractAddress } = JSON.parse(readFileSync(ADDRESS_JSON, "utf-8")) as {
      contractAddress: string;
    };
    if (!contractAddress) throw new Error(`No contractAddress in ${ADDRESS_JSON}`);

    // NIGHT color: the native SHIELDED token. In ledger-v8, shieldedToken().raw and
    // nativeToken().raw are both the all-zeros raw token type — the contract's
    // on-chain nativeToken() (native shielded NIGHT) maps to this same raw color.
    const NIGHT_COLOR: RawTokenType = shieldedToken().raw;
    // TICKET color: rawTokenType(domainSep, contractAddress) — the JS equivalent of
    // the Rust contractAddress.custom_shielded_token_type(domain), and exactly what
    // kernel.mintShielded(domainSep, …) mints inside settle.
    const TICKET_COLOR: RawTokenType = rawTokenType(DOMAIN_SEP, contractAddress);

    log("[0/8]", "contract + colors resolved");
    console.log("        contractAddress =", contractAddress);
    console.log("        NIGHT_COLOR     =", NIGHT_COLOR);
    console.log("        TICKET_COLOR    =", TICKET_COLOR);
    console.log("        managedDir      =", MANAGED_DIR);

    // ── [1/8] Master (operator) wallet — genesis-funded NIGHT + DUST ─────────
    log("[1/8]", "building master wallet (seed 0x..01)…");
    masterWallet = await buildWalletFacade(networkUrls, MASTER_SEED, "undeployed" as NetworkId);
    const masterShielded = await getInitialShieldedState(masterWallet.wallet.shielded);
    log("[1/8]", "master shielded address:", masterShielded.address.coinPublicKeyString());
    log("[1/8]", "master dust address:    ", masterWallet.dustAddress);

    // Master providers — used to prove, balance (DUST), submit, and read on-chain state.
    const masterProviders: any = configureMidnightNodeProviders(
      masterWallet.wallet,
      masterWallet.zswapSecretKeys,
      masterWallet.walletZswapSecretKeys,
      masterWallet.dustSecretKey,
      masterWallet.walletDustSecretKey,
      networkUrls,
      PRIVATE_STATE_STORE,
      MANAGED_DIR, // zkConfigPath = managedDir
      masterWallet.unshieldedKeystore,
    );
    log("[1/8]", "master providers configured (proof/wallet/publicData ready)");

    // Sanity: read the campaign BEFORE settling so we know the starting point.
    const before = await readOnChainCampaign(masterProviders, contractAddress);
    if (!before) throw new Error("Could not read on-chain contract state — is the contract deployed on this chain?");
    log("[1/8]", "on-chain campaign BEFORE:", bigintJson(before));
    if (before.status !== 0) {
      log("[1/8]", `WARNING: campaign status is ${before.status} (0=open). settle asserts status==open.`);
    }
    log("[1/8]", `target check: ticketsMinted(${before.ticketsMinted}) + ${TOTAL_TOKEN} must be <= targetTickets`);

    // The wallet facade does NOT block for funds, so the shielded balance + DUST may
    // not have synced yet (esp. right after a deploy spent some funds). Wait for both
    // before we try to fund the buyer or pay fees — otherwise: InsufficientFunds.
    log("[1/8]", "waiting for master shielded NIGHT + DUST to sync…");
    await waitForShieldedNight("[1/8] master", masterWallet.wallet, NIGHT_COLOR, TOTAL_NIGHT);
    await waitForDust("[1/8] master", masterWallet.wallet);
    log("[1/8]", "master is funded (NIGHT + DUST ready)");

    // ── [2/8] Buyer wallet — starts EMPTY, will hold ONLY NIGHT ──────────────
    log("[2/8]", "building buyer wallet (fresh seed)…");
    buyerWallet = await buildWalletFacade(networkUrls, BUYER_SEED, "undeployed" as NetworkId);
    const buyerShielded = await getInitialShieldedState(buyerWallet.wallet.shielded);
    const buyerAddress = buyerShielded.address; // ShieldedAddress — receiver for funding
    const buyerCpk = buyerWallet.zswapSecretKeys.coinPublicKey;          // CoinPublicKey (hex)
    const buyerEpk = buyerWallet.zswapSecretKeys.encryptionPublicKey;    // EncPublicKey (hex)
    log("[2/8]", "buyer shielded address:", buyerAddress.coinPublicKeyString());

    // ── [3/8] Fund the buyer: master sends exactly TOTAL_NIGHT NIGHT ─────────
    // On a long-lived dev chain, a transferTransaction can be rejected by the node if
    // the master's coin selection raced the chain (stale view → apparent double-spend).
    // Re-sync + retry a few times before giving up.
    log("[3/8]", `funding buyer with ${TOTAL_NIGHT} NIGHT from master…`);
    const FUND_RETRIES = 4;
    let fundTxId: string | undefined;
    for (let attempt = 1; attempt <= FUND_RETRIES; attempt++) {
      try {
        await waitForShieldedSync("[3/8] master", masterWallet.wallet);
        const ttl = new Date(Date.now() + 10 * 60_000);
        const fundRecipe = await (masterWallet.wallet as any).transferTransaction(
          [
            {
              type: "shielded",
              outputs: [{ type: NIGHT_COLOR, receiverAddress: buyerAddress, amount: TOTAL_NIGHT }],
            },
          ],
          { shieldedSecretKeys: masterWallet.zswapSecretKeys, dustSecretKey: masterWallet.dustSecretKey },
          { ttl },
        );
        const fundFinalized = await (masterWallet.wallet as any).finalizeTransaction(
          fundRecipe.transaction ?? fundRecipe,
        );
        fundTxId = await masterWallet.wallet.submitTransaction(fundFinalized);
        log("[3/8]", `funding tx submitted (attempt ${attempt}):`, fundTxId);
        break;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (attempt === FUND_RETRIES) throw new Error(`Funding failed after ${FUND_RETRIES} attempts: ${msg}`);
        log("[3/8]", `funding attempt ${attempt} failed (${msg}); re-syncing and retrying in 6s…`);
        await sleep(6_000);
      }
    }

    // ── [4/8] Wait for the buyer to receive the NIGHT, then locate the coin ──
    log("[4/8]", "waiting for buyer to receive NIGHT…");
    await waitForShieldedNight("[4/8] buyer", buyerWallet.wallet, NIGHT_COLOR, TOTAL_NIGHT);
    const { localState: buyerLocalState, coin: nightCoin } = await findBuyerNightCoin(
      buyerWallet.wallet,
      NIGHT_COLOR,
      TOTAL_NIGHT,
    );
    log("[4/8]", "buyer NIGHT coin located:", bigintJson(nightCoin));

    // ── [5/8] Build the owner settle() call GUARANTEED-ONLY (transcript in seg 0) ──
    // CRITICAL SEGMENT FIX (validated empirically against ledger-v8 8.0.3 + verified
    // against the Rust ledger source). createUnprovenCallTx is a TWO-step build:
    //   1. The compact runtime runs the circuit and PARTITIONS its transcript into
    //      [guaranteed, fallible]. For settle, the guaranteed time-to-dismiss budget
    //      heuristic (construct.rs partition_transcripts: 0.7 * min_time_to_dismiss)
    //      is exceeded, so the ENTIRE transcript (mint + receiveShielded + writeCoin)
    //      is pushed into the FALLIBLE slot — guaranteed is `undefined`.
    //   2. midnight-js then calls Transaction.fromPartsRandomized, dropping that
    //      fallible transcript into an intent at a RANDOM physical segment S.
    // The ledger keys a contract call's effects by LOGICAL segment (verify.rs:792-808,
    // 1410-1419): a GUARANTEED transcript's effects → segment 0; a FALLIBLE transcript's
    // effects → its physical segment S. So as built, the settle's effects split:
    //       mint (shieldedMints +totalToken TICKET) → effects keyed at segment S
    //       receiveShielded (claimedShieldedReceives) → keyed at segment S
    //   …while the matching receive COIN (in the guaranteed_coins ZSwap offer that
    //   zswapStateToOffer produced) is keyed at segment 0. effects_check
    //   (verify.rs:1480-1502) matches `claimedShieldedReceives` against the offer's
    //   contract-addressed output COMMITMENTS *per logical segment*; commitment@0 ≠
    //   claimed_receive@S ⇒ CommitmentsNEClaimedShieldedReceives ⇒ EffectsCheckFailure
    //   ⇒ substrate "Custom error: 186". (This is exactly the H3 segment-split failure.)
    //
    // THE FIX (the JS mirror of the Rust proof's guaranteed ContractCallPrototype):
    // re-assemble the call so its transcript sits in the GUARANTEED slot — its effects
    // are then keyed at LOGICAL segment 0, co-located with the buyer legs (which live in
    // guaranteed_coins, segment 0). We:
    //   • take the produced transcript + private (input/output/privateTranscriptOutputs)
    //     from createUnprovenCallTx,
    //   • build a ContractCallPrototype passing the transcript as the *guaranteed*
    //     transcript (fallible = undefined),
    //   • assemble it with Transaction.fromParts (NOT fromPartsRandomized) reusing the
    //     guaranteed ZSwap offer that already carries the receive coin,
    //   • fold BOTH buyer legs into the GUARANTEED offer (segment 0).
    // The guaranteed-section time-to-dismiss check (fees(params,true), verify.rs:609)
    // still passes — the partition only avoided guaranteed for fee *optimisation*; the
    // hard limit (min_time_to_dismiss, not 0.7×) has headroom. Result, imbalances(0):
    //       TICKET: +totalToken(mint) − totalToken(buyer out) = 0
    //       NIGHT:  −totalNight(receive) + totalNight(buyer in) = 0   (H1 holds, seg 0)
    log("[5/8]", "building owner settle() call (guaranteed-only)…");
    // The level private-state provider scopes its keys by contract address; it must be
    // told which contract we're operating on. createUnprovenCallTx then asserts the
    // private state is DEFINED, so we seed the empty private state ({} — the contract
    // declares no witnesses / no private state) under this contract's scope.
    masterProviders.privateStateProvider.setContractAddress(contractAddress);
    await masterProviders.privateStateProvider.set(PRIVATE_STATE_ID, {});
    log("[5/8]", "private state scoped + seeded ({})");
    const compiledContract = CompiledContract.make("contract-preorder", PreorderContract.Contract).pipe(
      CompiledContract.withWitnesses(witnesses as never),
      CompiledContract.withCompiledFileAssets(MANAGED_DIR),
    );
    const settleData: any = await createUnprovenCallTx(
      masterProviders,
      {
        compiledContract,
        circuitId: "settle",
        contractAddress,
        privateStateId: PRIVATE_STATE_ID,
        args: [TOTAL_TOKEN, TOTAL_NIGHT],
      } as any,
    );
    const builtTx: any = settleData.private.unprovenTx;
    // The circuit's partitioned transcript: [guaranteed, fallible]. For settle the whole
    // transcript lands in [1] (fallible); we hoist it into the guaranteed slot.
    const partitioned: any[] = settleData.public.partitionedTranscript ?? [];
    const settleTranscript = partitioned[0] ?? partitioned[1];
    if (!settleTranscript) throw new Error("settle produced no transcript");
    log(
      "[5/8]",
      `circuit partition: guaranteed=${partitioned[0] ? "present" : "undefined"}, ` +
        `fallible=${partitioned[1] ? "present" : "undefined"} → hoisting transcript to GUARANTEED`,
    );

    // Look up the ledger ContractOperation for `settle` (deserialize the on-chain state
    // into the ledger's ContractState, exactly as midnight-js's toLedgerContractState does).
    const onChainState = await masterProviders.publicDataProvider.queryContractState(contractAddress);
    if (!onChainState) throw new Error("Could not query contract state for op lookup");
    const ledgerContractState = LedgerContractState.deserialize(onChainState.serialize());
    const settleOp = ledgerContractState.operation("settle");
    if (!settleOp) throw new Error("settle operation not found on contract state");

    // Re-build the call with the transcript in the GUARANTEED slot.
    const callTtl = new Date(Date.now() + 60 * 60_000);
    const settleProto = new ContractCallPrototype(
      contractAddress,
      "settle",
      settleOp,
      settleTranscript,                    // guaranteed_public_transcript  ← the move
      undefined,                           // fallible_public_transcript
      settleData.private.privateTranscriptOutputs,
      settleData.private.input,
      settleData.private.output,
      communicationCommitmentRandomness(),
      "settle",                            // key_location (circuitId, as midnight-js uses)
    );
    // Reuse the guaranteed ZSwap offer createUnprovenCallTx already built — it carries the
    // contract-addressed receive coin (the −totalNight NIGHT leg of receiveShielded) at
    // segment 0, which effects_check matches against the now-guaranteed receive claim.
    const settleGuaranteedOffer: UnprovenOffer | undefined = builtTx.guaranteedOffer;
    const settleIntent = Intent.new(callTtl).addCall(settleProto);
    const settleUnproven: any = Transaction.fromParts(
      networkUrls.id,
      settleGuaranteedOffer,
      undefined,
      settleIntent,
    );
    log("[5/8]", "settle re-assembled guaranteed-only (Transaction.fromParts, transcript in segment 0)");

    // ── [6/8] Build buyer legs and FOLD them into the GUARANTEED offer (seg 0) ───
    log("[6/8]", "building buyer NIGHT input + TICKET output (both → guaranteed/segment 0)…");
    // Buyer NIGHT input: spend the 50-NIGHT coin. spend() → [newLocalState, UnprovenInput].
    const [, nightInputRaw] = buyerLocalState.spend(buyerWallet.zswapSecretKeys, nightCoin, SEGMENT);
    const nightInput: UnprovenInput = nightInputRaw;
    const nightInputOffer: UnprovenOffer = ZswapOffer.fromInput(nightInput, NIGHT_COLOR, TOTAL_NIGHT);

    // Buyer TICKET output: a self-addressed TICKET coin worth totalToken, in segment 0 so
    // it nets the contract's +totalToken mint (now also at segment 0).
    const wantCoin = createShieldedCoinInfo(TICKET_COLOR, TOTAL_TOKEN);
    const ticketOutput: UnprovenOutput = ZswapOutput.new(wantCoin, SEGMENT, buyerCpk, buyerEpk);
    const ticketOutputOffer: UnprovenOffer = ZswapOffer.fromOutput(ticketOutput, TICKET_COLOR, TOTAL_TOKEN);

    // Fold BOTH buyer legs into the GUARANTEED offer (segment 0). The settle's mint
    // (+TICKET) and receive (−NIGHT) effects are now also at segment 0, so all four legs
    // net there: TICKET +5−5=0, NIGHT −50+50=0.
    const buyerLegs: UnprovenOffer = nightInputOffer.merge(ticketOutputOffer);
    settleUnproven.guaranteedOffer = settleUnproven.guaranteedOffer
      ? settleUnproven.guaranteedOffer.merge(buyerLegs)
      : buyerLegs;

    // Pre-flight on the assembled (still UNPROVEN) tx: BOTH NIGHT and TICKET must net to 0
    // in segment 0 (the authoritative all-or-nothing balance check, H1).
    const checkSeg = (seg: number) => {
      const m: Map<TokenType, bigint> = settleUnproven.imbalances(seg);
      let night = 0n;
      let ticket = 0n;
      const pretty: Record<string, string> = {};
      for (const [tt, v] of m) {
        const raw = (tt as any).raw ?? (tt as any).tag ?? String(tt);
        pretty[`${(tt as any).tag ?? "?"}:${raw}`] = v.toString();
        if (raw === NIGHT_COLOR) night += v;
        if (raw === TICKET_COLOR) ticket += v;
      }
      return { night, ticket, pretty };
    };
    const seg0 = checkSeg(SEGMENT);
    log("[6/8]", `imbalances(segment 0): ${JSON.stringify(seg0.pretty)}  → NIGHT=${seg0.night}, TICKET=${seg0.ticket}`);
    if (seg0.night !== 0n) throw new Error(`NIGHT does not net to 0 in segment 0 (got ${seg0.night})`);
    if (seg0.ticket !== 0n) throw new Error(`TICKET does not net to 0 in segment 0 (got ${seg0.ticket})`);
    log("[6/8]", "pre-flight OK: NIGHT and TICKET both net to 0 in segment 0. H1 holds (guaranteed-only).");

    // ── [7/8] Prove the combined tx, balance (DUST only), submit ─────────────
    log("[7/8]", "proving combined settlement tx (settle + buyer legs)…");
    const merged = await masterProviders.proofProvider.proveTx(settleUnproven);
    log("[7/8]", "combined tx proven");

    // The funding tx consumed some master DUST; make sure it has regenerated before
    // we balance the settle tx (otherwise → InsufficientFunds on DUST).
    await waitForDust("[7/8] master", masterWallet.wallet);

    // Balance + submit with the MASTER wallet. CRITICAL: balance ONLY dust/fees
    // (`tokenKindsToBalance: ['dust']`). The combined tx is already fully ZSwap-balanced
    // (NIGHT nets to 0 in segment 0, TICKET nets to 0 in the mint segment), so there is
    // nothing for the shielded balancer to do — and the default ('all') would make the
    // shielded balancer inspect it and fail with Wallet.InsufficientFunds (the master
    // holds no tickets). We only owe DUST for fees. providers.walletProvider.balanceTx
    // hardcodes 'all', so we call the facade directly: bind →
    // balanceFinalizedTransaction(dust-only) → signRecipe (unshielded keystore signs)
    // → finalizeRecipe → submitTransaction.
    log("[7/8]", "balancing merged tx (DUST only) + submitting…");
    const settleTtl = new Date(Date.now() + 10 * 60_000);
    const bound = merged.bind();
    const recipe = await (masterWallet.wallet as any).balanceFinalizedTransaction(
      bound,
      { shieldedSecretKeys: masterWallet.zswapSecretKeys, dustSecretKey: masterWallet.dustSecretKey },
      { ttl: settleTtl, tokenKindsToBalance: ["dust"] },
    );
    const signedRecipe = await (masterWallet.wallet as any).signRecipe(recipe, (payload: Uint8Array) =>
      masterWallet!.unshieldedKeystore.signData(payload),
    );
    const finalized = await (masterWallet.wallet as any).finalizeRecipe(signedRecipe);

    // Submit the proven+balanced tx through the midnight `sendMnTransaction` extrinsic on
    // our own ApiPromise, with a status callback that reads the node's ACTUAL reason — both
    // pool-level rejections (.send() promise rejects with the node's message/data) and
    // in-block dispatch failures (result.dispatchError, decoded via registry.findMetaError).
    log("[7/8]", "submitting combined settlement tx to the node…");
    const nodeWsUrl = networkUrls.node.replace(/^http/, "ws"); // ApiPromise needs ws://
    const api = await ApiPromise.create({ provider: new WsProvider(nodeWsUrl), noInitWarn: true });
    const txHex =
      "0x" + Array.from(finalized.serialize() as Uint8Array, (b: number) => b.toString(16).padStart(2, "0")).join("");
    let settleTxId: string;
    try {
      settleTxId = await new Promise<string>((resolve, reject) => {
        let unsub: (() => void) | undefined;
        (api.tx as any).midnight
          .sendMnTransaction(txHex)
          .send((result: any) => {
            try {
              const status = result?.status;
              if (result?.dispatchError) {
                let reason = result.dispatchError.toString();
                try {
                  if (result.dispatchError.isModule) {
                    const meta = api.registry.findMetaError(result.dispatchError.asModule);
                    reason = `${meta.section}.${meta.name}: ${(meta.docs ?? []).join(" ")}`;
                  }
                } catch {
                  /* keep raw reason */
                }
                if (unsub) unsub();
                reject(new Error(`node dispatchError: ${reason}`));
                return;
              }
              if (status?.isInBlock) {
                if (unsub) unsub();
                resolve(status.asInBlock.toHex());
              } else if (status?.isFinalized) {
                if (unsub) unsub();
                resolve(status.asFinalized.toHex());
              } else if (status?.isDropped || status?.isInvalid || status?.isUsurped) {
                if (unsub) unsub();
                reject(new Error(`node rejected tx: status=${status.type}`));
              }
            } catch (cbErr) {
              reject(cbErr instanceof Error ? cbErr : new Error(String(cbErr)));
            }
          })
          .then((u: () => void) => {
            unsub = u;
          })
          .catch((sendErr: unknown) => {
            const msg = sendErr instanceof Error ? sendErr.message : String(sendErr);
            const data = (sendErr as any)?.data ? ` | data: ${(sendErr as any).data}` : "";
            reject(new Error(`node submission rejected: ${msg}${data}`));
          });
      });
    } finally {
      await api.disconnect().catch(() => {});
    }
    log("[7/8]", "SETTLEMENT IN BLOCK, blockHash:", settleTxId);

    // ── [8/8] Verify it APPLIED on-chain ────────────────────────────────────
    log("[8/8]", "verifying settlement applied (polling on-chain state + campaign API)…");
    const wantTickets = before.ticketsMinted + TOTAL_TOKEN;
    const start = Date.now();
    let applied: Awaited<ReturnType<typeof readOnChainCampaign>> = null;
    while (Date.now() - start < VERIFY_TIMEOUT_MS) {
      applied = await readOnChainCampaign(masterProviders, contractAddress);
      const api = await fetchCampaignApi();
      const elapsed = ((Date.now() - start) / 1000).toFixed(0);
      log(
        "[8/8]",
        `(${elapsed}s) on-chain ticketsMinted=${applied?.ticketsMinted ?? "?"} ` +
          `(want ${wantTickets}) | settlements=${applied?.settlements ?? "?"} | ` +
          `api=${api ? `ticketsMinted=${api.tickets_minted ?? api.ticketsMinted ?? "?"}` : "down"}`,
      );
      if (applied && applied.ticketsMinted >= wantTickets) break;
      await sleep(3_000);
    }

    if (!applied || applied.ticketsMinted < wantTickets) {
      throw new Error(
        `Settlement did NOT apply: ticketsMinted=${applied?.ticketsMinted ?? "null"} < expected ${wantTickets}`,
      );
    }

    // Final cross-checks against the contract asserts.
    const okNight = applied.nightReceived >= before.nightReceived + TOTAL_NIGHT;
    const okVault = applied.vaultValue >= TOTAL_NIGHT;
    const apiFinal = await fetchCampaignApi();

    console.log("");
    console.log("==================== RESULT ====================");
    console.log("on-chain campaign AFTER:", bigintJson(applied));
    console.log("campaign API AFTER:     ", apiFinal ? bigintJson(apiFinal) : "(node API on :9999 not running)");
    console.log("ticketsMinted:", before.ticketsMinted, "→", applied.ticketsMinted, `(+${TOTAL_TOKEN})`);
    console.log("nightReceived:", before.nightReceived, "→", applied.nightReceived, okNight ? "OK" : "MISMATCH");
    console.log("vault value:  ", applied.vaultValue, okVault ? "OK (>= 50)" : "MISMATCH");
    console.log("settle txId:  ", settleTxId);

    if (!okNight) throw new Error("nightReceived did not increase by totalNight");
    if (!okVault) throw new Error("contract vault did not bank totalNight");

    console.log("");
    console.log("================================================");
    console.log("  PASS — atomic settlement applied: buyer got 5 tickets, contract banked 50 NIGHT.");
    console.log("================================================");

    await stopWallets(masterWallet, buyerWallet);
    masterWallet = null;
    buyerWallet = null;
    process.exit(0);
  } catch (err) {
    console.error("");
    console.error("================================================");
    console.error("  FAIL — atomic settlement gate errored:");
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
    const decoded = decodeNodeRejection(errMsg);
    if (decoded) console.error(`  ↳ decoded node rejection: ${decoded}`);
    // Effect/SDK errors hide the real reason in a nested `cause` chain and/or
    // non-enumerable props — unwrap everything we can to surface the node's rejection.
    const dumpErr = (e: unknown, label: string) => {
      if (e === null || e === undefined) return;
      try {
        const props = e instanceof Object ? Object.getOwnPropertyNames(e) : [];
        const picked: Record<string, unknown> = {};
        for (const p of props) {
          if (p === "stack") continue;
          try {
            picked[p] = (e as any)[p];
          } catch {
            /* ignore getters that throw */
          }
        }
        const inspect = (globalThis as any).Bun?.inspect as undefined | ((v: unknown, o?: unknown) => string);
        console.error(`  ↳ ${label}:`, inspect ? inspect(picked, { depth: 4 }) : bigintJson(picked));
      } catch {
        console.error(`  ↳ ${label} (raw):`, String(e));
      }
    };
    dumpErr(err, "error props");
    let cause: unknown = (err as any)?.cause;
    let depth = 0;
    while (cause && depth < 8) {
      console.error(`  ↳ cause[${depth}]:`, cause instanceof Error ? (cause.stack ?? cause.message) : bigintJson(cause));
      dumpErr(cause, `cause[${depth}] props`);
      cause = (cause as any)?.cause;
      depth++;
    }
    console.error("================================================");
    await stopWallets(masterWallet, buyerWallet);
    process.exit(1);
  }
}

async function stopWallets(...wallets: (WalletResult | null)[]): Promise<void> {
  for (const w of wallets) {
    if (!w) continue;
    try {
      await w.wallet.stop();
    } catch {
      /* ignore stop errors */
    }
  }
}

await main();
