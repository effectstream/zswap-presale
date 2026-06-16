// Client-side NIGHT→TOKENX exchange — the "load-bearing" guaranteed-only (segment 0)
// construction, ported from packages/harness/src/exchange.ts to the browser. The
// standard callTx path fails proving (the mint lands in a fallible segment), so we
// re-assemble the exchange call guaranteed-only and fold the buyer's NIGHT-input +
// self-addressed TOKENX-output into the single guaranteed offer, then prove + submit
// via the balancer (which pays DUST). Single-buyer self-serve (post-90% / gate-free).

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
} from "@midnight-ntwrk/ledger-v8";
import { createUnprovenCallTx } from "@midnight-ntwrk/midnight-js-contracts";
import { CompiledContract } from "@midnight-ntwrk/compact-js";
import * as PreorderContract from "@midnight-preorder/contract-preorder/contract";
import { witnesses } from "@midnight-preorder/contract-preorder";
import { buildBrowserProviders, PRESALE_PRIVATE_STATE_ID } from "./providers";
import type { ConnectedWallet, MidnightConfig } from "./wallet";

const SEGMENT = 0;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const NIGHT_COLOR: any = (shieldedToken() as any).raw;
// TOKENX color = rawTokenType(0x08×32 domain, contract) — mirrors harness tokenXColor.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tokenXColor = (addr: string): any => rawTokenType(new Uint8Array(32).fill(0x08), addr);

// First emitted value of an rxjs-style observable, without importing rxjs.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function firstValue<T>(obs: any): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let sub: any;
    sub = obs.subscribe({
      next: (v: T) => {
        resolve(v);
        queueMicrotask(() => sub?.unsubscribe?.());
      },
      error: reject,
    });
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function findExactCoin(walletFacade: any, color: unknown, want: bigint) {
  const state = await firstValue<unknown>(walletFacade.state());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const localState = (state as any)?.shielded?.state?.state;
  if (!localState) throw new Error("could not read ZswapLocalState (shielded.state.state)");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const available: any[] = (state as any)?.shielded?.availableCoins ?? [];
  const matches = available.filter((c) => c.coin.type === color);
  const exact = matches.find((c) => c.coin.value === want);
  if (!exact) {
    throw new Error(`no coin worth exactly ${want} (available: ${matches.map((c) => c.coin.value).join(", ") || "none"})`);
  }
  return { localState, coin: exact.coin };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function checkImbalances(tx: any, segment: number, colorA: unknown, colorB: unknown): { a: bigint; b: bigint } {
  const m: Map<unknown, bigint> = tx.imbalances(segment);
  let a = 0n;
  let b = 0n;
  for (const [tt, v] of m) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const raw = (tt as any)?.raw ?? (tt as any)?.tag ?? String(tt);
    if (raw === colorA) a += v;
    if (raw === colorB) b += v;
  }
  return { a, b };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function submitViaBalancer(provenTx: any): Promise<string> {
  const hex = "0x" + Array.from(provenTx.serialize() as Uint8Array, (x: number) => x.toString(16).padStart(2, "0")).join("");
  const body = {
    data: {
      address: "operator",
      addressType: 0,
      input: JSON.stringify({ tx: hex, txStage: "unbound" }),
      timestamp: new Date().toISOString(),
      target: "midnight-balancer",
    },
    confirmationLevel: "wait-receipt",
    timeoutMs: 600_000,
  };
  const res = await fetch("/balancer/send-input", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`balancer /send-input ${res.status}: ${text.slice(0, 400)}`);
  const out = JSON.parse(text);
  if (!out.success) throw new Error(`balancer reported failure: ${text.slice(0, 400)}`);
  return out.transactionHash ?? "(submitted via balancer)";
}

/** Poll the (live-syncing) facade until it holds a NIGHT coin worth exactly `want`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function waitForExactNightCoin(walletFacade: any, want: bigint, timeoutMs = 180_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      await findExactCoin(walletFacade, NIGHT_COLOR, want);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  throw new Error(`timed out waiting for an exact ${want} NIGHT coin to sync`);
}

/** Build + prove + submit a single-buyer NIGHT→TOKENX exchange, client-side. */
export async function buildProveSubmitExchange(
  wallet: ConnectedWallet,
  cfg: MidnightConfig,
  totalToken: bigint,
  totalNight: bigint,
): Promise<{ txHash: string; imbalances: { night: string; token: string } }> {
  const providers = buildBrowserProviders(wallet, cfg);
  const contractAddress = cfg.contractAddress;
  const TOKENX_COLOR = tokenXColor(contractAddress);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const wr = wallet.walletResult as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const facade = wallet.walletFacade as any;

  // Buyer private state — zero secrets (gate-free / post-90% needs no auth).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const psp = providers.privateStateProvider as any;
  psp.setContractAddress?.(contractAddress);
  await psp.set(PRESALE_PRIVATE_STATE_ID, { intermediarySecret: new Uint8Array(32), ownerSecret: new Uint8Array(32) });

  const compiledContract = CompiledContract.make(
    "contract-preorder",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (PreorderContract as any).Contract,
  ).pipe(CompiledContract.withWitnesses(witnesses as never), CompiledContract.withCompiledFileAssets("./"));

  // 1) Build exchange() call (the SDK puts the transcript in a partition).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const exchangeData: any = await createUnprovenCallTx(providers as never, {
    compiledContract,
    circuitId: "exchange",
    contractAddress,
    privateStateId: PRESALE_PRIVATE_STATE_ID,
    args: [totalToken, totalNight],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  const builtTx = exchangeData.private.unprovenTx;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const partitioned: any[] = exchangeData.public.partitionedTranscript ?? [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const transcript: any = partitioned[0] ?? partitioned[1];
  if (!transcript) throw new Error("exchange produced no transcript");

  // 2) Look up the ledger ContractOperation for exchange.
  const onChainState = await providers.publicDataProvider.queryContractState(contractAddress);
  if (!onChainState) throw new Error("could not query contract state");
  const lcs = LedgerContractState.deserialize(onChainState.serialize());
  const exchangeOp = lcs.operation("exchange");
  if (!exchangeOp) throw new Error("exchange operation not found");

  // 3) Re-assemble the call GUARANTEED-ONLY (transcript in segment 0).
  const proto = new ContractCallPrototype(
    contractAddress,
    "exchange",
    exchangeOp,
    transcript,
    undefined,
    exchangeData.private.privateTranscriptOutputs,
    exchangeData.private.input,
    exchangeData.private.output,
    communicationCommitmentRandomness(),
    "exchange",
  );
  const intent = Intent.new(new Date(Date.now() + 60 * 60_000)).addCall(proto);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const unproven: any = Transaction.fromParts("undeployed", builtTx.guaranteedOffer, undefined, intent);

  // 4) Fold the buyer's NIGHT input + self-addressed TOKENX output into segment 0.
  const { localState, coin } = await findExactCoin(facade, NIGHT_COLOR, totalNight);
  const [, nightInput] = localState.spend(wr.zswapSecretKeys, coin, SEGMENT);
  const nightInputOffer = ZswapOffer.fromInput(nightInput, NIGHT_COLOR, totalNight);
  const wantCoin = createShieldedCoinInfo(TOKENX_COLOR, totalToken);
  const tokenOutput = ZswapOutput.new(wantCoin, SEGMENT, wr.zswapSecretKeys.coinPublicKey, wr.zswapSecretKeys.encryptionPublicKey);
  const tokenOutputOffer = ZswapOffer.fromOutput(tokenOutput, TOKENX_COLOR, totalToken);
  const buyerLegs = nightInputOffer.merge(tokenOutputOffer);
  unproven.guaranteedOffer = unproven.guaranteedOffer ? unproven.guaranteedOffer.merge(buyerLegs) : buyerLegs;

  // 5) Pre-flight: both NIGHT and TOKENX must net to 0 in segment 0.
  const seg = checkImbalances(unproven, SEGMENT, NIGHT_COLOR, TOKENX_COLOR);
  if (seg.a !== 0n) throw new Error(`NIGHT does not net to 0 in segment 0 (got ${seg.a})`);
  if (seg.b !== 0n) throw new Error(`TOKENX does not net to 0 in segment 0 (got ${seg.b})`);

  // 6) Prove (proof server) → submit via the balancer (DUST + submit).
  const proven = await providers.proofProvider.proveTx(unproven);
  const txHash = await submitViaBalancer(proven);
  return { txHash, imbalances: { night: seg.a.toString(), token: seg.b.toString() } };
}
