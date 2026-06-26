// Client-side NIGHT→TOKENX exchange — the "load-bearing" guaranteed-only (segment 0)
// construction. The standard callTx path fails proving (the mint lands in a fallible
// segment), so we re-assemble the exchange call guaranteed-only and fold the buyer's
// NIGHT-input + self-addressed TOKENX-output into the single guaranteed offer, then
// prove + submit via the balancer (which pays DUST). Single-buyer self-serve
// (post-90% / gate-free).

import {
  createShieldedCoinInfo,
  ZswapOutput,
  ZswapOffer,
  ContractCallPrototype,
  ContractState as LedgerContractState,
  Intent,
  Transaction,
  communicationCommitmentRandomness,
} from "@midnight-ntwrk/ledger-v8";
import { createUnprovenCallTx } from "@midnight-ntwrk/midnight-js-contracts";
import {
  SEGMENT,
  tokenXColor,
  PRESALE_PRIVATE_STATE_ID,
  findCoinAtLeast,
  checkImbalances,
  compilePresaleContract,
} from "../core/index.ts";
import { buildBrowserProviders, buildConnectorProviders } from "./providers.ts";
import type { ConnectedWallet, MidnightConfig } from "./wallet.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function submitViaBalancer(provenTx: any): Promise<string> {
  const hex = "0x" + Array.from(provenTx.serialize() as Uint8Array, (x: number) => x.toString(16).padStart(2, "0")).join("");
  return submitHexViaBalancer(hex);
}

/** Ship an already-serialized PROVEN, UNBOUND tx hex to the batcher (DUST + bind + submit).
    Accepts the wallet's hex (no "0x") or our own ("0x"); the batcher wants the "0x" form. */
async function submitHexViaBalancer(txHex: string): Promise<string> {
  const hex = txHex.startsWith("0x") ? txHex : "0x" + txHex;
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

/**
 * Pre-90% (gated) path: build + prove the buyer's OWN unbalanced NIGHT→TOKENX offer
 * client-side — NIGHT input (any coin >= cost) + self-addressed TOKENX output + NIGHT
 * change, NO contract call — and return the serialized PROVEN ("unbound") tx as hex,
 * ready to POST to the operator (POST /api/offers). The operator merges it into the
 * gated `exchange` it proves with the intermediary secret (it holds the secret; the
 * buyer never does), settling the buyer at the 90% batch. The proven offer round-trips
 * via Transaction.deserialize("signature","proof","pre-binding",…) on the operator.
 */
export async function buildBuyerOffer(
  wallet: ConnectedWallet,
  cfg: MidnightConfig,
  totalToken: bigint,
  totalNight: bigint,
  tokenswapAddress: string,
): Promise<{ provenTxHex: string; shieldedAddress: string | undefined; imbalances: { night: string; token: string } }> {
  // Browser-extension wallet: it can't expose secret keys, so it can't build the raw
  // localState.spend offer the seed wallet does. The connector's makeIntent is the swap-init
  // primitive — "an unbalanced intent containing desired inputs and outputs" — exactly the
  // buyer's offer: spend `totalNight` USDMx, receive `totalToken` TOKENX (no matching input;
  // the operator's gated exchange fills it on merge). The wallet proves its own spend; the
  // operator merges + the batcher pays DUST.
  if (wallet.kind === "extension") {
    return buildBuyerOfferViaConnector(wallet, cfg, totalToken, totalNight, tokenswapAddress);
  }
  const providers = buildBrowserProviders(wallet, cfg);
  const TOKENX_COLOR = tokenXColor(cfg.contractAddress); // the sold token (presale-minted)
  const USDMX_COLOR = tokenXColor(tokenswapAddress);     // the payment token (tokenswap-minted)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const wr = wallet.walletResult as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const facade = wallet.walletFacade as any;

  let coinSel;
  try {
    coinSel = await findCoinAtLeast(facade, USDMX_COLOR, totalNight);
  } catch {
    throw new Error(`Insufficient USDMx to commit (need ${totalNight}). Mint USDMx from the Faucet tab.`);
  }
  const { localState, coin } = coinSel;
  const coinValue = coin.value as bigint;
  const [, payInput] = localState.spend(wr.zswapSecretKeys, coin, SEGMENT);
  const payInputOffer = ZswapOffer.fromInput(payInput, USDMX_COLOR, coinValue);
  const wantCoin = createShieldedCoinInfo(TOKENX_COLOR, totalToken);
  const tokenOutput = ZswapOutput.new(wantCoin, SEGMENT, wr.zswapSecretKeys.coinPublicKey, wr.zswapSecretKeys.encryptionPublicKey);
  const tokenOutputOffer = ZswapOffer.fromOutput(tokenOutput, TOKENX_COLOR, totalToken);
  let buyerLegs = payInputOffer.merge(tokenOutputOffer);
  const change = coinValue - totalNight;
  if (change > 0n) {
    const changeCoin = createShieldedCoinInfo(USDMX_COLOR, change);
    const changeOutput = ZswapOutput.new(changeCoin, SEGMENT, wr.zswapSecretKeys.coinPublicKey, wr.zswapSecretKeys.encryptionPublicKey);
    buyerLegs = buyerLegs.merge(ZswapOffer.fromOutput(changeOutput, USDMX_COLOR, change));
  }

  // A bare offer transaction (no contract call) — unbalanced alone; nets once the
  // operator merges it with the contract's `exchange`. Confirm the buyer's own deltas:
  // USDMx surplus +totalNight (input net of change), TOKENX deficit -totalToken.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const unproven: any = Transaction.fromParts(cfg.networkId, buyerLegs, undefined, undefined);
  const seg = checkImbalances(unproven, SEGMENT, USDMX_COLOR, TOKENX_COLOR);
  if (seg.a !== totalNight) throw new Error(`buyer USDMx delta ${seg.a} != +${totalNight}`);
  if (seg.b !== -totalToken) throw new Error(`buyer TOKENX delta ${seg.b} != -${totalToken}`);

  const proven = await providers.proofProvider.proveTx(unproven);
  const hex = Array.from(proven.serialize() as Uint8Array, (x: number) => x.toString(16).padStart(2, "0")).join("");
  return {
    provenTxHex: hex,
    shieldedAddress: wallet.shieldedAddressBech32 ?? wallet.shieldedAddress,
    imbalances: { night: seg.a.toString(), token: seg.b.toString() },
  };
}

/**
 * Extension equivalent of buildBuyerOffer (gated commit). Uses the connector's makeIntent to
 * build the buyer's UNBALANCED USDMx→TOKENX swap offer (spend USDMx input, receive self-addressed
 * TOKENX output — no matching input, so it only nets when the operator merges the gated exchange).
 * payFees:false so no DUST is folded in (the operator/batcher sponsor it). Returns the serialized
 * proven offer hex to POST to /api/offers, exactly like the seed-wallet path.
 *
 * SPIKE: makeIntent's exact output (proven? which segment?) can only be validated against a REAL
 * extension. The operator's validatePostedOffer requires it to deserialize as
 * Transaction<SignatureEnabled,Proof,PreBinding> with SEGMENT-0 deltas {USDMx:+night, TOKENX:-tokens};
 * if makeIntent puts the legs in a non-zero intent segment, that check will reject it and we adapt.
 */
async function buildBuyerOfferViaConnector(
  wallet: ConnectedWallet,
  cfg: MidnightConfig,
  totalToken: bigint,
  totalNight: bigint,
  tokenswapAddress: string,
): Promise<{ provenTxHex: string; shieldedAddress: string | undefined; imbalances: { night: string; token: string } }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const api = wallet.connectorApi as any;
  if (!api) throw new Error("no connector API on the extension wallet");
  const recipient = wallet.shieldedAddressBech32;
  if (!recipient) throw new Error("extension wallet has no shielded (bech32) address for the token output");
  const USDMX_COLOR = String(tokenXColor(tokenswapAddress)); // payment token (raw hex)
  const TOKENX_COLOR = String(tokenXColor(cfg.contractAddress)); // sold token (raw hex)

  const { tx } = await api.makeIntent(
    [{ kind: "shielded", type: USDMX_COLOR, value: totalNight }],
    [{ kind: "shielded", type: TOKENX_COLOR, value: totalToken, recipient }],
    { intentId: "random", payFees: false },
  );
  const provenTxHex = String(tx).replace(/^0x/, "");
  return {
    provenTxHex,
    shieldedAddress: recipient,
    imbalances: { night: totalNight.toString(), token: (-totalToken).toString() },
  };
}

/** Build + prove + submit a single-buyer NIGHT→TOKENX exchange, client-side. */
export async function buildProveSubmitExchange(
  wallet: ConnectedWallet,
  cfg: MidnightConfig,
  totalToken: bigint,
  totalNight: bigint,
  tokenswapAddress: string,
): Promise<{ txHash: string; imbalances: { night: string; token: string } }> {
  // Browser-extension wallet (preview+): the extension proves + balances + submits; it holds the
  // keys, so we build the exchange() call and let it add the buyer's USDMx input + token output.
  if (wallet.kind === "extension") {
    return exchangeViaConnector(wallet, cfg, totalToken, totalNight);
  }
  const providers = buildBrowserProviders(wallet, cfg);
  const contractAddress = cfg.contractAddress;
  const TOKENX_COLOR = tokenXColor(contractAddress);   // the sold token (presale-minted)
  const USDMX_COLOR = tokenXColor(tokenswapAddress);   // the payment token (tokenswap-minted)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const wr = wallet.walletResult as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const facade = wallet.walletFacade as any;

  // Buyer private state — zero secrets (gate-free / post-90% needs no auth).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const psp = providers.privateStateProvider as any;
  psp.setContractAddress?.(contractAddress);
  await psp.set(PRESALE_PRIVATE_STATE_ID, { intermediarySecret: new Uint8Array(32), ownerSecret: new Uint8Array(32) });

  const compiledContract = compilePresaleContract();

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
  const unproven: any = Transaction.fromParts(cfg.networkId, builtTx.guaranteedOffer, undefined, intent);

  // 4) Fold the buyer's USDMx input + self-addressed TOKENX output into segment 0.
  //    The buyer mints USDMx on demand (the Faucet), so it spends ANY USDMx coin worth
  //    >= the cost and sends the remainder back to itself as change — keeping USDMx
  //    net-zero in segment 0 without needing an exact-value coin.
  let coinSel;
  try {
    coinSel = await findCoinAtLeast(facade, USDMX_COLOR, totalNight);
  } catch {
    throw new Error(`Insufficient USDMx to buy (need ${totalNight}). Mint USDMx from the Faucet tab.`);
  }
  const { localState, coin } = coinSel;
  const coinValue = coin.value as bigint;
  const [, payInput] = localState.spend(wr.zswapSecretKeys, coin, SEGMENT);
  const payInputOffer = ZswapOffer.fromInput(payInput, USDMX_COLOR, coinValue);
  const wantCoin = createShieldedCoinInfo(TOKENX_COLOR, totalToken);
  const tokenOutput = ZswapOutput.new(wantCoin, SEGMENT, wr.zswapSecretKeys.coinPublicKey, wr.zswapSecretKeys.encryptionPublicKey);
  const tokenOutputOffer = ZswapOffer.fromOutput(tokenOutput, TOKENX_COLOR, totalToken);
  let buyerLegs = payInputOffer.merge(tokenOutputOffer);
  // Change: send (coinValue - totalNight) USDMx back to self so USDMx nets to 0.
  const change = coinValue - totalNight;
  if (change > 0n) {
    const changeCoin = createShieldedCoinInfo(USDMX_COLOR, change);
    const changeOutput = ZswapOutput.new(changeCoin, SEGMENT, wr.zswapSecretKeys.coinPublicKey, wr.zswapSecretKeys.encryptionPublicKey);
    const changeOffer = ZswapOffer.fromOutput(changeOutput, USDMX_COLOR, change);
    buyerLegs = buyerLegs.merge(changeOffer);
  }
  unproven.guaranteedOffer = unproven.guaranteedOffer ? unproven.guaranteedOffer.merge(buyerLegs) : buyerLegs;

  // 5) Pre-flight: both USDMx and TOKENX must net to 0 in segment 0.
  const seg = checkImbalances(unproven, SEGMENT, USDMX_COLOR, TOKENX_COLOR);
  if (seg.a !== 0n) throw new Error(`USDMx does not net to 0 in segment 0 (got ${seg.a})`);
  if (seg.b !== 0n) throw new Error(`TOKENX does not net to 0 in segment 0 (got ${seg.b})`);

  // 6) Prove (proof server) → submit via the balancer (DUST + submit).
  const proven = await providers.proofProvider.proveTx(unproven);
  const txHash = await submitViaBalancer(proven);
  return { txHash, imbalances: { night: seg.a.toString(), token: seg.b.toString() } };
}

/**
 * Gate-free / post-90% buy via a browser-EXTENSION wallet (DApp connector). Builds the same
 * guaranteed-only exchange() call but WITHOUT folding the buyer's legs manually (no key access).
 * Instead: the extension PROVES the call, then the wallet folds the buyer's USDMx input + the
 * received-token output to balance the shielded tokens (payFees:false — no DUST), and the still-
 * unbound tx is shipped to our BATCHER for DUST + bind + submit — so the buyer never pays DUST,
 * exactly like the local path. (If payFees:false turns out to bind the tx, the batcher will reject
 * it and we fall back to cp.balanceAndSubmit, i.e. the buyer pays their own DUST.)
 */
async function exchangeViaConnector(
  wallet: ConnectedWallet,
  cfg: MidnightConfig,
  totalToken: bigint,
  totalNight: bigint,
): Promise<{ txHash: string; imbalances: { night: string; token: string } }> {
  const cp = buildConnectorProviders(wallet, cfg);
  const contractAddress = cfg.contractAddress;

  // Zero-secret private state (gate-free needs no auth).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const psp = cp.privateStateProvider as any;
  psp.setContractAddress?.(contractAddress);
  await psp.set(PRESALE_PRIVATE_STATE_ID, { intermediarySecret: new Uint8Array(32), ownerSecret: new Uint8Array(32) });

  const compiledContract = compilePresaleContract();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const exchangeData: any = await createUnprovenCallTx(cp as never, {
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

  const onChainState = await cp.publicDataProvider.queryContractState(contractAddress);
  if (!onChainState) throw new Error("could not query contract state");
  const lcs = LedgerContractState.deserialize(onChainState.serialize());
  const exchangeOp = lcs.operation("exchange");
  if (!exchangeOp) throw new Error("exchange operation not found");
  const proto = new ContractCallPrototype(
    contractAddress, "exchange", exchangeOp, transcript, undefined,
    exchangeData.private.privateTranscriptOutputs, exchangeData.private.input, exchangeData.private.output,
    communicationCommitmentRandomness(), "exchange",
  );
  const intent = Intent.new(new Date(Date.now() + 60 * 60_000)).addCall(proto);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const unproven: any = Transaction.fromParts(cfg.networkId, builtTx.guaranteedOffer, undefined, intent);

  const proven = await cp.prove(unproven);
  // Wallet folds the buyer's USDMx input + received-token output (no DUST) → batcher adds DUST + submits.
  const balancedHex = await cp.balanceTokensNoDust(proven);
  const txHash = await submitHexViaBalancer(balancedHex);
  return { txHash, imbalances: { night: "0", token: "0" } };
}
