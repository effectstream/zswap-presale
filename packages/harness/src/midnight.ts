/**
 * midnight.ts — the proven Midnight mechanism, lifted verbatim from gate.ts and
 * generalized to N buyers + batching.
 *
 * Everything in here is a faithful copy of the load-bearing code paths in
 * gate.ts (which proves a 1-buyer atomic settlement APPLIES on-chain). The only
 * generalization is that `settleBatch` / `redeemBatch` fold MANY buyer legs into
 * the ONE guaranteed offer of a single settle/redeem call.
 *
 * NOTHING here reinvents the gate.ts mechanism — same wallet build, same funding,
 * same guaranteed-only call construction, same raw-node submission, same verify.
 */

// MUST be the first import line (initializes the onchain runtime WASM).
import "@midnight-ntwrk/onchain-runtime-v3";

// Storage password + network id MUST be set before anything touches the SDK.
process.env.MIDNIGHT_STORAGE_PASSWORD ??= "YourPasswordMy1!";
import { setNetworkId, type NetworkId } from "@midnight-ntwrk/midnight-js-network-id";
setNetworkId("undeployed");

import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import * as Rx from "rxjs";

import {
  buildWalletFacade,
  configureMidnightNodeProviders,
  getInitialShieldedState,
  registerNightForDust,
  midnightNetworkConfig,
  type WalletResult,
} from "@effectstream/midnight-contracts";

import { UnshieldedAddress } from "@midnight-ntwrk/wallet-sdk-address-format";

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
import { ApiPromise, WsProvider } from "@polkadot/api";

import { PreorderContract, witnesses } from "@midnight-preorder/contract-preorder";

// ────────────────────────────────────────────────────────────────────────────
// Constants (mirrors gate.ts)
// ────────────────────────────────────────────────────────────────────────────

const HERE = path.dirname(fileURLToPath(import.meta.url));
// packages/harness/src → packages/contracts-midnight/...
export const CONTRACTS_MIDNIGHT = path.resolve(HERE, "../../contracts-midnight");
export const ADDRESS_JSON = path.join(CONTRACTS_MIDNIGHT, "contract-preorder.undeployed.json");
export const MANAGED_DIR = path.join(CONTRACTS_MIDNIGHT, "contract-preorder/src/managed");

// Token domain separators — must match deploy.ts defaults (07×32 ticket, 08×32 token).
const TICKET_DOMAIN_SEP = new Uint8Array(32).fill(0x07);
const TOKEN_DOMAIN_SEP = new Uint8Array(32).fill(0x08);

export const PRIVATE_STATE_ID = "preorderPrivateState";
export const PRIVATE_STATE_STORE = "preorder-private-state";

// Block-size ceiling for buyer legs per settle/redeem tx. Measured ceiling ~18
// pairs; 16 gives headroom (one settle/redeem tx == one block).
export const BATCH_LIMIT = 16;

export const SEGMENT = 0; // everything nets in the guaranteed segment

// Master/operator seed (genesis-funded on the undeployed local net): 0x00..01.
export const MASTER_SEED = midnightNetworkConfig.walletSeed;

// ── Funder-pool / batch-funding config (env-overridable) ──────────────────────
// FUNDER_POOL_SIZE includes the master: a value of 5 means master + 4 secondaries.
export const FUNDER_POOL_SIZE = Math.max(1, Number(process.env.FUNDER_POOL_SIZE ?? 5));
// Max shielded NIGHT outputs in ONE funding transferTransaction. The measured
// ceiling for a multi-output transfer (1 funder input + K outputs + change + DUST)
// is ~36–37 outputs before block_usage exceeds 200,000 (see measure-fund-ceiling.ts
// / docs/SIZING.md). 30 leaves comfortable headroom for change/DUST jitter.
export const FUND_CHUNK_SIZE = Math.max(1, Number(process.env.FUND_CHUNK_SIZE ?? 30));
// Shielded NIGHT each secondary funder is seeded with at startup (one big
// allocation so it can fund many buyer-chunks before needing a refill). This is
// the NIGHT a funder PAYS OUT to buyers. Default 1e12.
export const FUNDER_SEED_NIGHT = BigInt(process.env.FUNDER_SEED_NIGHT ?? "1000000000000");
// Unshielded NIGHT each secondary funder is seeded with so it can generate DUST
// to pay its OWN fees. DUST generates at rate = night_STARS × generation_decay_rate
// (8267) specks/sec, so 5e11 STARS yields ~4 DUST/sec — far above any tx-fee
// threshold within a couple of blocks. Default 5e11.
export const FUNDER_DUST_NIGHT = BigInt(process.env.FUNDER_DUST_NIGHT ?? "500000000000");
// Wait (ms) AFTER a funder's unshielded NIGHT lands, BEFORE submitting its
// dust-registration tx. The registration self-funds its own fee from the
// generationless dust its NIGHT has accrued (the SDK sets the registration's
// allowFeePayment = generatedNow). Freshly-received NIGHT has ~0 accrued, so the
// registration must wait a beat — otherwise the node rejects it with
// "Custom error: 168" (InsufficientDustForRegistrationFee). Empirically (probe-dust2.ts,
// against this undeployed stack) 0s FAILS and ~12–30s SUCCEEDS; 30s is the safe default.
export const FUNDER_DUST_PREREG_WAIT_MS = Number(process.env.FUNDER_DUST_PREREG_WAIT_MS ?? 30_000);
// Hard budget (ms) for a secondary's whole dust bootstrap (pre-reg wait + register
// + accrual). Generous so accrual on a slower stack still gets a real chance, but
// finite so startup never hangs. Must comfortably exceed FUNDER_DUST_PREREG_WAIT_MS.
export const FUNDER_DUST_TIMEOUT_MS = Number(process.env.FUNDER_DUST_TIMEOUT_MS ?? 180_000);

export const networkUrls = {
  id: "undeployed",
  indexer: midnightNetworkConfig.indexer,
  indexerWS: midnightNetworkConfig.indexerWS,
  node: midnightNetworkConfig.node,
  proofServer: midnightNetworkConfig.proofServer,
} as const;

// Midnight runtime "Custom error: N" codes for a rejected transaction (gate.ts).
const MALFORMED_ERROR_CODES: Record<number, string> = {
  177: "IntentSegmentIdCollision",
  178: "IntentAtGuaranteedSegmentId",
  182: "TransactionApplicationError",
  183: "BalanceCheckOutOfBounds",
  184: "BalanceCheckConversionFailure",
  185: "PedersenCheckFailure (declared coins not cryptographically backed)",
  186: "EffectsCheckFailure (contract Effects do not reconcile with the tx's ZSwap parts)",
  187: "DisjointCheckFailure",
  188: "SequencingCheckFailure",
};

export function decodeNodeRejection(message: string): string | undefined {
  const m = message.match(/Custom error:\s*(\d+)/);
  if (!m) return undefined;
  const code = Number(m[1]);
  return `Custom error ${code} = ${MALFORMED_ERROR_CODES[code] ?? "unmapped MalformedError variant"}`;
}

// ────────────────────────────────────────────────────────────────────────────
// Small helpers
// ────────────────────────────────────────────────────────────────────────────

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function bigintJson(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
}

export function randomSeed(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** NIGHT color: the native shielded token (all-zeros raw token type). */
export const NIGHT_COLOR: RawTokenType = shieldedToken().raw;

/** TICKET color for a given contract: rawTokenType(0x07×32, addr). (legacy; unused by the presale flow) */
export function ticketColor(contractAddress: string): RawTokenType {
  return rawTokenType(TICKET_DOMAIN_SEP, contractAddress);
}

/** TOKEN color (rawTokenType of the 0x08 token domain) for a given contract. */
export function tokenColor(contractAddress: string): RawTokenType {
  return rawTokenType(TOKEN_DOMAIN_SEP, contractAddress);
}

/** TOKENX color = the contract's minted-token color (0x08 token domain). */
export const tokenXColor = tokenColor;

export function readContractAddress(): string {
  const { contractAddress } = JSON.parse(readFileSync(ADDRESS_JSON, "utf-8")) as {
    contractAddress: string;
  };
  if (!contractAddress) throw new Error(`No contractAddress in ${ADDRESS_JSON}`);
  return contractAddress;
}

// ────────────────────────────────────────────────────────────────────────────
// Wallet balance / sync helpers (verbatim from gate.ts)
// ────────────────────────────────────────────────────────────────────────────

/** Read state.shielded.balances[color] for a facade wallet. */
export async function readShieldedBalance(
  wallet: WalletResult["wallet"],
  color: RawTokenType,
): Promise<bigint> {
  const state: any = await Rx.firstValueFrom(wallet.state());
  const balances = state?.shielded?.balances ?? {};
  return (balances[color] as bigint) ?? 0n;
}

/** Wait until the shielded wallet is STRICTLY synced to the chain tip. */
export async function waitForShieldedSync(
  wallet: WalletResult["wallet"],
  timeoutMs = 600_000,
): Promise<void> {
  await Rx.firstValueFrom(
    wallet.state().pipe(
      Rx.filter((s: any) => s?.shielded?.state?.progress?.isStrictlyComplete?.() === true),
      Rx.timeout({ each: timeoutMs, with: () => Rx.throwError(() => new Error(`shielded sync timeout`)) }),
    ),
  );
}

/** Read the DUST balance (needed to pay fees). */
export async function readDustBalance(wallet: WalletResult["wallet"]): Promise<bigint> {
  const state: any = await Rx.firstValueFrom(wallet.state());
  const now = new Date();
  try {
    return (state?.dust?.walletBalance?.(now) ?? state?.dust?.balance?.(now) ?? 0n) as bigint;
  } catch {
    return 0n;
  }
}

/** Poll a wallet until its shielded balance in `color` reaches `want`. */
export async function waitForShieldedAmount(
  wallet: WalletResult["wallet"],
  color: RawTokenType,
  want: bigint,
  timeoutMs = 600_000,
  onTick?: (bal: bigint) => void,
): Promise<void> {
  const start = Date.now();
  let last = -1n;
  while (Date.now() - start < timeoutMs) {
    const bal = await readShieldedBalance(wallet, color);
    if (bal !== last) {
      onTick?.(bal);
      last = bal;
    }
    if (bal >= want) return;
    await sleep(2_000);
  }
  throw new Error(`Timed out waiting for shielded balance to reach ${want} (last=${last})`);
}

/** Poll a wallet until it has any positive DUST (so it can pay fees). */
export async function waitForDust(
  wallet: WalletResult["wallet"],
  timeoutMs = 600_000,
): Promise<bigint> {
  const start = Date.now();
  let last = -1n;
  while (Date.now() - start < timeoutMs) {
    const bal = await readDustBalance(wallet);
    if (bal !== last) last = bal;
    if (bal > 0n) return bal;
    await sleep(2_000);
  }
  throw new Error(`Timed out waiting for DUST balance > 0 (last=${last})`);
}

/**
 * Find a single available coin in a wallet of `color` worth exactly `want`.
 * settle/redeem require Σ inputs == total, so each buyer must spend an EXACT coin.
 */
export async function findExactCoin(
  wallet: WalletResult["wallet"],
  color: RawTokenType,
  want: bigint,
): Promise<{ localState: any; coin: QualifiedShieldedCoinInfo }> {
  const state: any = await Rx.firstValueFrom(wallet.state());
  const localState = state?.shielded?.state?.state; // CoreWallet.state → ZswapLocalState
  if (!localState) throw new Error("Could not read ZswapLocalState (state.shielded.state.state)");
  const available: ReadonlyArray<{ coin: QualifiedShieldedCoinInfo }> =
    state?.shielded?.availableCoins ?? [];
  const matches = available.filter((c) => c.coin.type === color);
  const exact = matches.find((c) => c.coin.value === want);
  if (!exact) {
    throw new Error(
      `No coin worth exactly ${want} of color ${color} found ` +
        `(available: ${matches.map((c) => c.coin.value).join(", ") || "none"}). ` +
        `The ZSwap input must equal the per-buyer total.`,
    );
  }
  return { localState, coin: exact.coin };
}

// ────────────────────────────────────────────────────────────────────────────
// On-chain campaign read — the ZSwap presale ledger.
// ────────────────────────────────────────────────────────────────────────────

export interface OnChainCampaign {
  price: bigint;
  targetTokens: bigint;
  threshold90: bigint;
  nightMode: number; // 0=locked (pump.fun) 1=released (presale)
  tokenName: string;
  status: number; // 0=open 1=locked
  tokensSold: bigint;
  nightReceived: bigint;
  exchangeCount: bigint;
  cancelCount: bigint;
  vaultValue: bigint;
}

export async function readOnChainCampaign(
  providers: any,
  contractAddress: string,
): Promise<OnChainCampaign | null> {
  const cs = await providers.publicDataProvider.queryContractState(contractAddress);
  if (!cs) return null;
  const led: any = (PreorderContract as any).ledger(cs.data);
  return {
    price: (led.price as bigint) ?? 0n,
    targetTokens: (led.targetTokens as bigint) ?? 0n,
    threshold90: (led.threshold90 as bigint) ?? 0n,
    nightMode: Number(led.nightMode ?? 0n),
    tokenName: (led.tokenName as string) ?? "",
    status: Number(led.status ?? 0n),
    tokensSold: (led.tokensSold as bigint) ?? 0n,
    nightReceived: (led.nightReceived as bigint) ?? 0n,
    exchangeCount: (led.exchangeCount as bigint) ?? 0n,
    cancelCount: (led.cancelCount as bigint) ?? 0n,
    // The NIGHT held in the contract == nightReceived (incremented on exchange,
    // decremented on cancel, zeroed on withdraw). DON'T read led.nightVault.value:
    // after a full drain the vault cell still points at the now-spent coin, so it
    // reads stale. nightReceived is the authoritative held balance.
    vaultValue: (led.nightReceived as bigint) ?? 0n,
  };
}

/**
 * The wallet's coin public key as raw 32 bytes — used as the cancel/withdraw
 * `recipient` arg (the contract's sendShielded sends NIGHT to this raw ZswapCoinPublicKey).
 * The facade's `coinPublicKey` is a 64-char HEX STRING (gate.ts: "CoinPublicKey (hex)"),
 * so decode it to 32 bytes. (Tolerate a raw Uint8Array too, just in case.)
 */
export function cpkBytes(handle: ManagedWallet): Uint8Array {
  const cpk: any = handle.coinPublicKey;
  if (cpk instanceof Uint8Array) return Uint8Array.from(cpk);
  if (typeof cpk === "string") {
    const hex = cpk.replace(/^0x/, "");
    const pairs = hex.match(/.{1,2}/g) ?? [];
    const bytes = Uint8Array.from(pairs.map((h) => parseInt(h, 16)));
    if (bytes.length !== 32) throw new Error(`cpkBytes: expected 32 bytes from coinPublicKey, got ${bytes.length}`);
    return bytes;
  }
  throw new Error(`cpkBytes: unexpected coinPublicKey form: ${typeof cpk}`);
}

// ────────────────────────────────────────────────────────────────────────────
// Wallet construction
// ────────────────────────────────────────────────────────────────────────────

export interface ManagedWallet {
  result: WalletResult;
  shieldedAddress: any; // ShieldedAddress (receiver for funding)
  shieldedAddressString: string;
  coinPublicKey: any; // CoinPublicKey
  encryptionPublicKey: any; // EncPublicKey
}

export async function buildWallet(seed: string): Promise<ManagedWallet> {
  const result = await buildWalletFacade(networkUrls, seed, "undeployed" as NetworkId);
  const shielded = await getInitialShieldedState(result.wallet.shielded);
  return {
    result,
    shieldedAddress: shielded.address,
    shieldedAddressString: shielded.address.coinPublicKeyString(),
    coinPublicKey: result.zswapSecretKeys.coinPublicKey,
    encryptionPublicKey: result.zswapSecretKeys.encryptionPublicKey,
  };
}

/** Build provider bundle for a wallet (prove/balance/submit/read). Mirrors gate.ts [1/8]. */
export function buildProviders(wallet: WalletResult): any {
  return configureMidnightNodeProviders(
    wallet.wallet,
    wallet.zswapSecretKeys,
    wallet.walletZswapSecretKeys,
    wallet.dustSecretKey,
    wallet.walletDustSecretKey,
    networkUrls,
    PRIVATE_STATE_STORE,
    MANAGED_DIR,
    wallet.unshieldedKeystore,
  );
}

export async function stopWallet(w: ManagedWallet | WalletResult | null): Promise<void> {
  if (!w) return;
  const wallet = (w as ManagedWallet).result?.wallet ?? (w as WalletResult).wallet;
  try {
    await wallet?.stop();
  } catch {
    /* ignore stop errors */
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Funding (verbatim from gate.ts [3/8], with retry)
// ────────────────────────────────────────────────────────────────────────────

/**
 * Master sends EXACTLY `amount` NIGHT to `receiverAddress` (a single coin of that
 * value). settle pins Σ inputs == totalNight, so each buyer's funding coin must
 * equal that buyer's price·tickets exactly.
 */
export async function fundShielded(
  master: WalletResult,
  receiverAddress: any,
  amount: bigint,
  onLog?: (msg: string) => void,
): Promise<string> {
  const FUND_RETRIES = 4;
  let fundTxId: string | undefined;
  for (let attempt = 1; attempt <= FUND_RETRIES; attempt++) {
    try {
      await waitForShieldedSync(master.wallet);
      const ttl = new Date(Date.now() + 10 * 60_000);
      const fundRecipe = await (master.wallet as any).transferTransaction(
        [
          {
            type: "shielded",
            outputs: [{ type: NIGHT_COLOR, receiverAddress, amount }],
          },
        ],
        { shieldedSecretKeys: master.zswapSecretKeys, dustSecretKey: master.dustSecretKey },
        { ttl },
      );
      const fundFinalized = await (master.wallet as any).finalizeTransaction(
        fundRecipe.transaction ?? fundRecipe,
      );
      fundTxId = await master.wallet.submitTransaction(fundFinalized);
      onLog?.(`funding tx submitted (attempt ${attempt}): ${fundTxId}`);
      return fundTxId;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (attempt === FUND_RETRIES) throw new Error(`Funding failed after ${FUND_RETRIES} attempts: ${msg}`);
      onLog?.(`funding attempt ${attempt} failed (${msg}); re-syncing and retrying in 6s…`);
      await sleep(6_000);
    }
  }
  throw new Error("unreachable");
}

/**
 * Multi-output funding: a funder sends MANY shielded NIGHT outputs in ONE
 * `transferTransaction`. Each output is exactly that recipient's `amount` (a
 * single coin of that value), preserving the exact-coin-per-buyer rule that
 * settle's "Σ inputs == totalNight" assertion depends on.
 *
 * This is the same wallet path as `fundShielded` (transfer → finalize → submit),
 * just with K entries in the SDK's `outputs` array. K must stay under the
 * per-block proof ceiling (see FUND_CHUNK_SIZE / measure-fund-ceiling.ts): one
 * funder input + K outputs + a change output + DUST balancing must total
 * ≤ 200,000 block_usage. The funder's change coin re-syncs ~1–2 blocks later, so
 * a funder must serialize its own consecutive txs (the caller enforces this).
 */
export async function fundShieldedMulti(
  funder: WalletResult,
  outputs: { address: any; amount: bigint }[],
  onLog?: (msg: string) => void,
): Promise<string> {
  if (outputs.length === 0) throw new Error("fundShieldedMulti: empty outputs");
  const FUND_RETRIES = 4;
  for (let attempt = 1; attempt <= FUND_RETRIES; attempt++) {
    try {
      await waitForShieldedSync(funder.wallet);
      const ttl = new Date(Date.now() + 10 * 60_000);
      const fundRecipe = await (funder.wallet as any).transferTransaction(
        [
          {
            type: "shielded",
            outputs: outputs.map((o) => ({
              type: NIGHT_COLOR,
              receiverAddress: o.address,
              amount: o.amount,
            })),
          },
        ],
        { shieldedSecretKeys: funder.zswapSecretKeys, dustSecretKey: funder.dustSecretKey },
        { ttl },
      );
      const fundFinalized = await (funder.wallet as any).finalizeTransaction(
        fundRecipe.transaction ?? fundRecipe,
      );
      const fundTxId = await funder.wallet.submitTransaction(fundFinalized);
      onLog?.(`multi-output funding tx submitted (${outputs.length} outputs, attempt ${attempt}): ${fundTxId}`);
      return fundTxId;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (attempt === FUND_RETRIES)
        throw new Error(`Multi-output funding failed after ${FUND_RETRIES} attempts: ${msg}`);
      onLog?.(`multi-output funding attempt ${attempt} failed (${msg}); re-syncing and retrying in 6s…`);
      await sleep(6_000);
    }
  }
  throw new Error("unreachable");
}

/**
 * The UnshieldedAddress OBJECT (with `.data: Buffer`) for a wallet, derived from
 * its unshielded keystore. The SDK's unshielded `transferTransaction` needs this
 * object, not the bech32 string.
 */
export function unshieldedAddressOf(w: WalletResult): UnshieldedAddress {
  const addrHex = (w as any).unshieldedKeystore.getAddress() as string;
  return new UnshieldedAddress(Buffer.from(addrHex, "hex"));
}

/**
 * Master sends UNSHIELDED NIGHT to many recipients in ONE transferTransaction.
 * Unshielded NIGHT is what generates DUST (after registerNightForDust), so this
 * is how a secondary funder is bootstrapped to pay its own fees. Shielded NIGHT
 * (which settle spends) does NOT generate DUST — measured in probe-dust.ts.
 */
export async function fundUnshieldedMulti(
  master: WalletResult,
  outputs: { address: UnshieldedAddress; amount: bigint }[],
  onLog?: (msg: string) => void,
): Promise<string> {
  if (outputs.length === 0) throw new Error("fundUnshieldedMulti: empty outputs");
  const FUND_RETRIES = 4;
  for (let attempt = 1; attempt <= FUND_RETRIES; attempt++) {
    try {
      await waitForShieldedSync(master.wallet);
      const ttl = new Date(Date.now() + 10 * 60_000);
      const recipe = await (master.wallet as any).transferTransaction(
        [
          {
            type: "unshielded",
            outputs: outputs.map((o) => ({ type: NIGHT_COLOR, receiverAddress: o.address, amount: o.amount })),
          },
        ],
        { shieldedSecretKeys: master.zswapSecretKeys, dustSecretKey: master.dustSecretKey },
        { ttl },
      );
      // An unshielded SPEND must be signed by the unshielded keystore — a plain
      // finalizeTransaction does NOT sign unshielded inputs and the node rejects
      // it. Sign via signRecipe → finalizeRecipe (validated in probe-dust.ts).
      const signed = await (master.wallet as any).signRecipe(recipe, (payload: Uint8Array) =>
        master.unshieldedKeystore.signData(payload),
      );
      const finalized = await (master.wallet as any).finalizeRecipe(signed);
      const txId = await master.wallet.submitTransaction(finalized);
      onLog?.(`unshielded funding tx submitted (${outputs.length} outputs, attempt ${attempt}): ${txId}`);
      return txId;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (attempt === FUND_RETRIES)
        throw new Error(`Unshielded funding failed after ${FUND_RETRIES} attempts: ${msg}`);
      onLog?.(`unshielded funding attempt ${attempt} failed (${msg}); re-syncing and retrying in 6s…`);
      await sleep(6_000);
    }
  }
  throw new Error("unreachable");
}

/**
 * Seed many secondary funders in ONE master transferTransaction: each gets a
 * shielded NIGHT output (to pay out to buyers) AND an unshielded NIGHT output
 * (to attempt DUST generation for its own fees). One combined tx keeps startup
 * to a single block. Signed via the unshielded keystore (an unshielded SPEND
 * needs it).
 */
export async function fundFunderSeed(
  master: WalletResult,
  funders: { shieldedAddress: any; unshieldedAddress: UnshieldedAddress }[],
  shieldedAmount: bigint,
  unshieldedAmount: bigint,
  onLog?: (msg: string) => void,
): Promise<string> {
  if (funders.length === 0) throw new Error("fundFunderSeed: no funders");
  const FUND_RETRIES = 4;
  for (let attempt = 1; attempt <= FUND_RETRIES; attempt++) {
    try {
      await waitForShieldedSync(master.wallet);
      const ttl = new Date(Date.now() + 10 * 60_000);
      const recipe = await (master.wallet as any).transferTransaction(
        [
          {
            type: "shielded",
            outputs: funders.map((f) => ({ type: NIGHT_COLOR, receiverAddress: f.shieldedAddress, amount: shieldedAmount })),
          },
          {
            type: "unshielded",
            outputs: funders.map((f) => ({ type: NIGHT_COLOR, receiverAddress: f.unshieldedAddress, amount: unshieldedAmount })),
          },
        ],
        { shieldedSecretKeys: master.zswapSecretKeys, dustSecretKey: master.dustSecretKey },
        { ttl },
      );
      // Combined tx spends unshielded NIGHT → must be signed by the keystore.
      const signed = await (master.wallet as any).signRecipe(recipe, (payload: Uint8Array) =>
        master.unshieldedKeystore.signData(payload),
      );
      const finalized = await (master.wallet as any).finalizeRecipe(signed);
      const txId = await master.wallet.submitTransaction(finalized);
      onLog?.(`funder-seed tx submitted (${funders.length} funders × {shielded ${shieldedAmount}, unshielded ${unshieldedAmount}}, attempt ${attempt}): ${txId}`);
      return txId;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (attempt === FUND_RETRIES) throw new Error(`Funder-seed failed after ${FUND_RETRIES} attempts: ${msg}`);
      onLog?.(`funder-seed attempt ${attempt} failed (${msg}); re-syncing and retrying in 6s…`);
      await sleep(6_000);
    }
  }
  throw new Error("unreachable");
}

// ────────────────────────────────────────────────────────────────────────────
// DUST bootstrap for a secondary funder (validated in probe-dust2.ts)
// ────────────────────────────────────────────────────────────────────────────

/** Sum of available UNSHIELDED NIGHT UTXOs ({utxo, meta}) in a wallet state. */
async function unshieldedNightTotal(wallet: WalletResult["wallet"]): Promise<bigint> {
  const s: any = await Rx.firstValueFrom(wallet.state());
  const utxos: any[] = s?.unshielded?.availableCoins ?? [];
  return utxos.reduce((a, c) => a + (c?.utxo?.value ?? 0n), 0n);
}

/** Available unregistered unshielded NIGHT UTXOs ({utxo, meta}) for a wallet. */
async function unregisteredNightUtxos(wallet: WalletResult["wallet"]): Promise<any[]> {
  const s: any = await Rx.firstValueFrom(wallet.state());
  const utxos: any[] = s?.unshielded?.availableCoins ?? [];
  return utxos.filter((c) => c?.meta?.registeredForDustGeneration === false);
}

/** Wait until the unshielded + dust sub-wallets are both strictly synced. */
export async function waitForUnshieldedDustSync(
  wallet: WalletResult["wallet"],
  timeoutMs = 120_000,
): Promise<void> {
  await Rx.firstValueFrom(
    wallet.state().pipe(
      Rx.filter(
        (s: any) =>
          s?.unshielded?.progress?.isStrictlyComplete?.() === true &&
          s?.dust?.state?.progress?.isStrictlyComplete?.() === true,
      ),
      Rx.timeout({ each: timeoutMs, with: () => Rx.throwError(() => new Error("unshielded+dust sync timeout")) }),
    ),
  );
}

/** Poll a wallet until it observes >= `want` UNSHIELDED NIGHT (UTXO sum). */
export async function waitForUnshieldedNight(
  wallet: WalletResult["wallet"],
  want: bigint,
  timeoutMs = 300_000,
  onTick?: (bal: bigint) => void,
): Promise<void> {
  const start = Date.now();
  let last = -1n;
  while (Date.now() - start < timeoutMs) {
    const total = await unshieldedNightTotal(wallet);
    if (total !== last) {
      onTick?.(total);
      last = total;
    }
    if (total >= want) return;
    await sleep(2_000);
  }
  throw new Error(`Timed out waiting for unshielded NIGHT to reach ${want} (last=${last})`);
}

/**
 * Make a secondary funder DUST-capable by registering its unshielded NIGHT for
 * dust generation, then waiting for dust to accrue. This is the EXACT recipe
 * validated against the live undeployed stack (see probe-dust2.ts):
 *
 *   1. (caller already funded the wallet with unshielded NIGHT)
 *   2. WAIT `preRegWaitMs` after the NIGHT lands — the SDK's registration recipe
 *      self-funds its own fee from the NIGHT's accrued *generationless* dust
 *      (registration.allowFeePayment = generatedNow). Freshly-received NIGHT has
 *      ~0 accrued, so submitting immediately is rejected with "Custom error: 168"
 *      (InsufficientDustForRegistrationFee). A short wait lets the on-chain
 *      generationless availability clear the fee by the time the tx is applied.
 *   3. Build + sign the registration recipe (delegates the wallet's NIGHT to its
 *      OWN dust address) and submit it FROM THE SECONDARY (self-funded — no master
 *      sponsorship needed; the NIGHT pays its own registration fee).
 *   4. Poll the wallet's dust balance until > 0 (accrues in ~1–2 blocks; with the
 *      default 5e11-STARS seed that's hundreds of DUST, far above any fee).
 *
 * Returns the dust balance acquired (0n if it never appeared within the budget).
 * Idempotent-ish: if the NIGHT is already registered it just waits for dust.
 */
export async function bootstrapFunderDust(
  funder: WalletResult,
  opts: { preRegWaitMs: number; dustWaitMs: number; onLog?: (m: string) => void },
): Promise<bigint> {
  const { preRegWaitMs, dustWaitMs, onLog } = opts;
  const wallet: any = funder.wallet;

  await waitForUnshieldedDustSync(wallet);

  // Already registered (e.g. a retry / restart)? Skip straight to the dust wait.
  const already = await unregisteredNightUtxos(wallet);
  if (already.length === 0) {
    const existing = await unshieldedNightTotal(wallet);
    if (existing === 0n) {
      onLog?.("no unshielded NIGHT to register for dust");
      return await readDustBalance(wallet);
    }
    onLog?.("unshielded NIGHT already registered for dust; waiting for accrual…");
    return await waitForDust(wallet, dustWaitMs).catch(() => 0n);
  }

  // Step 2: let the NIGHT accrue some generationless dust before registering.
  onLog?.(`waiting ${preRegWaitMs}ms for NIGHT to accrue generationless dust before registering…`);
  await sleep(preRegWaitMs);

  // Step 3: build + sign + submit the self-funded registration (retry a couple
  // of times — if the wait was a touch short the node returns err 168; a small
  // extra wait + rebuild clears it because more dust has since generated).
  const dustAddr = await wallet.dust.getAddress();
  const REG_RETRIES = 4;
  let submitted = false;
  for (let attempt = 1; attempt <= REG_RETRIES; attempt++) {
    const unregistered = await unregisteredNightUtxos(wallet);
    if (unregistered.length === 0) {
      submitted = true; // someone/last attempt already registered it
      break;
    }
    try {
      const recipe = await wallet.registerNightUtxosForDustGeneration(
        unregistered,
        funder.unshieldedKeystore.getPublicKey(),
        (payload: Uint8Array) => funder.unshieldedKeystore.signData(payload),
        dustAddr,
      );
      const finalized = await wallet.finalizeTransaction(recipe.transaction);
      const txId = await wallet.submitTransaction(finalized);
      onLog?.(`dust-registration submitted (attempt ${attempt}): ${txId}`);
      submitted = true;
      break;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const decoded = decodeNodeRejection(msg);
      if (attempt === REG_RETRIES) {
        onLog?.(`dust-registration failed after ${REG_RETRIES} attempts (${msg}${decoded ? `; ${decoded}` : ""})`);
        return 0n;
      }
      onLog?.(
        `dust-registration attempt ${attempt} rejected (${msg}${decoded ? `; ${decoded}` : ""}); waiting ${preRegWaitMs}ms for more generationless dust and retrying…`,
      );
      await sleep(preRegWaitMs);
    }
  }
  if (!submitted) return 0n;

  // Step 4: wait for dust to actually accrue.
  onLog?.("registration applied; waiting for dust to accrue…");
  return await waitForDust(wallet, dustWaitMs).catch(() => 0n);
}

// ────────────────────────────────────────────────────────────────────────────
// Raw-node submission (verbatim from gate.ts [7/8])
// ────────────────────────────────────────────────────────────────────────────

/**
 * Submit a proven+balanced+finalized tx through the raw `midnight.sendMnTransaction`
 * extrinsic so a rejection surfaces the node's ACTUAL reason (the facade wrappers
 * strip it). Returns the in-block (or finalized) block hash.
 */
export async function submitToNode(finalized: any): Promise<string> {
  const nodeWsUrl = networkUrls.node.replace(/^http/, "ws");
  const api = await ApiPromise.create({ provider: new WsProvider(nodeWsUrl), noInitWarn: true });
  const txHex =
    "0x" + Array.from(finalized.serialize() as Uint8Array, (b: number) => b.toString(16).padStart(2, "0")).join("");
  try {
    return await new Promise<string>((resolve, reject) => {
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
}

/** URL of the operator's balancing-adapter batcher (the second batcher; pays DUST + submits). */
export const BALANCER_URL = process.env.BALANCER_URL ?? "http://localhost:3334";

/**
 * Submit a PROVEN, pre-binding ("unbound") merged tx via the balancing-adapter
 * batcher. The two-batcher split: THIS harness is the intermediary — it builds +
 * proves the merged exchange/cancel/withdraw tx; the balancer (a separate
 * MidnightBalancingAdapter process) then adds DUST fees from its OWN wallet
 * (the operator supplies no NIGHT) and submits. Returns the submitted tx hash.
 *
 * Hands the proven tx to POST /send-input as {tx: hex, txStage: "unbound"};
 * confirmationLevel "wait-receipt" makes the call return once it's on-chain.
 */
export async function submitViaBalancer(provenTx: any, timeoutMs = 600_000): Promise<string> {
  const hex =
    "0x" + Array.from(provenTx.serialize() as Uint8Array, (b: number) => b.toString(16).padStart(2, "0")).join("");
  const body = {
    data: {
      address: "operator",
      addressType: 0,
      input: JSON.stringify({ tx: hex, txStage: "unbound" }),
      timestamp: new Date().toISOString(),
      target: "midnight-balancer",
    },
    confirmationLevel: "wait-receipt",
    timeoutMs,
  };
  const res = await fetch(`${BALANCER_URL}/send-input`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs + 30_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`balancer /send-input ${res.status}: ${text.slice(0, 400)}`);
  let out: any;
  try {
    out = JSON.parse(text);
  } catch {
    throw new Error(`balancer returned non-JSON: ${text.slice(0, 200)}`);
  }
  if (!out.success) throw new Error(`balancer reported failure: ${text.slice(0, 400)}`);
  return out.transactionHash ?? "(submitted via balancer)";
}

// ────────────────────────────────────────────────────────────────────────────
// Re-exports the modules need
// ────────────────────────────────────────────────────────────────────────────

export {
  CompiledContract,
  createUnprovenCallTx,
  ZswapOutput,
  ZswapOffer,
  ContractCallPrototype,
  LedgerContractState,
  Intent,
  Transaction,
  communicationCommitmentRandomness,
  createShieldedCoinInfo,
  PreorderContract,
  witnesses,
  registerNightForDust,
  UnshieldedAddress,
};
export type {
  WalletResult,
  RawTokenType,
  QualifiedShieldedCoinInfo,
  TokenType,
  UnprovenInput,
  UnprovenOutput,
  UnprovenOffer,
};
