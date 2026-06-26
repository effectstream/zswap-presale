// Client-side TOKENX faucet/swap — the wallet builds + proves the tokenswap circuit
// calls and ships the proven, UNBOUND tx to the balancer (which pays DUST + submits),
// exactly like the presale buy (buildProveSubmitExchange). No self-balanced DUST — that
// is what failed in the isolated test (BalanceCheckOverspend / InvalidDustSpendProof).
//
// Four ops, all on the connected wallet's own keys:
//   mintShielded   — mint shielded TOKENX to the wallet (self-contained: the contract
//                    mints + outputs, so build → prove → balancer; no folded legs).
//   mintUnshielded — mint unshielded (public) TOKENX to the wallet (self-contained).
//   unshield       — spend a shielded TOKENX coin, receive unshielded (fold a shielded
//                    input into segment 0, like the NIGHT input in the presale buy).
//   shield         — spend unshielded TOKENX, receive shielded (fold an unshielded
//                    UtxoSpend input — the one genuinely new leg type).

import {
  ZswapOffer,
  encodeShieldedCoinInfo,
  encodeUserAddress,
} from "@midnight-ntwrk/ledger-v8";
import { createUnprovenCallTx, submitCallTx } from "@midnight-ntwrk/midnight-js-contracts";
import { TokenswapContract } from "@midnight-preorder/contract-tokenswap";
import {
  SEGMENT,
  tokenXColor,
  firstValue,
  findCoinAtLeast,
  checkImbalances,
  compileTokenswapContract,
  TOKENSWAP_PRIVATE_STATE_ID,
} from "../core/index.ts";
import { buildBrowserProviders, buildConnectorProviders } from "./providers.ts";
import type { ConnectedWallet, MidnightConfig } from "./wallet.ts";

const TS_PSID = TOKENSWAP_PRIVATE_STATE_ID;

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

function hexToBytes(hex: string, len?: number): Uint8Array {
  const clean = hex.replace(/^0x/, "");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  if (len && out.length !== len) {
    const padded = new Uint8Array(len);
    padded.set(out.slice(0, len));
    return padded;
  }
  return out;
}

function bytesToHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** The wallet's shielded coin public key (recipient for mintShielded), as 32 raw bytes. */
function walletCoinPk(wallet: ConnectedWallet): Uint8Array {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const wr = wallet.walletResult as any;
  const cpkHex = String(wr?.zswapSecretKeys?.coinPublicKey ?? wallet.shieldedAddress ?? "").replace(/^0x/, "");
  if (cpkHex.length < 64) throw new Error("wallet coinPublicKey unavailable");
  return hexToBytes(cpkHex, 32);
}

/** The wallet's unshielded UserAddress STRING — the keystore's own address, which is the
    identity its unshielded sync tracks (so mints to it actually land in the wallet). */
function walletUserAddressStr(wallet: ConnectedWallet): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ks = (wallet.walletResult as any)?.unshieldedKeystore;
  const fromKs = ks?.getAddress?.();
  return String(fromKs ?? wallet.unshieldedAddress ?? "");
}

/** That UserAddress encoded into the Compact ABI form (Uint8Array) for a {bytes} field. */
function walletUserAddress(wallet: ConnectedWallet): Uint8Array {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return encodeUserAddress(walletUserAddressStr(wallet) as any);
}

interface SwapCfg extends MidnightConfig {
  /** The tokenswap contract address (distinct from the presale `contractAddress`). */
  contractAddress: string;
}

/** Build the unproven call tx for a tokenswap circuit (shared by all four ops). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function buildCall(wallet: ConnectedWallet, cfg: SwapCfg, circuitId: string, args: unknown[]): Promise<{ providers: any; callData: any }> {
  const providers = buildBrowserProviders(wallet, cfg);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const psp = providers.privateStateProvider as any;
  psp.setContractAddress?.(cfg.contractAddress);
  await psp.set(TS_PSID, {}); // tokenswap has no witness secrets
  const compiledContract = compileTokenswapContract();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const callData: any = await createUnprovenCallTx(providers as never, {
    compiledContract,
    circuitId,
    contractAddress: cfg.contractAddress,
    privateStateId: TS_PSID,
    args,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  return { providers, callData };
}

/** mintShielded / mintUnshielded — self-contained: the contract mints AND creates the
    recipient output, so the SDK's built tx is token-balanced. We just prove it and let
    the balancer add DUST (instead of self-balancing, which failed in isolation). */
async function mintSelfContained(
  wallet: ConnectedWallet,
  cfg: SwapCfg,
  circuitId: "mintShielded" | "mintUnshielded",
  args: unknown[],
): Promise<{ txHash: string }> {
  // Extension wallet: the EXTENSION proves the call (it holds the keys), but balancing +
  // finalization go through our BATCHER — exactly like the local path below — so the buyer
  // never pays DUST/NIGHT (the operator sponsors it). The mint is self-contained (the contract
  // creates the recipient output), so the proven tx is token-balanced and the batcher only adds
  // DUST. cp.prove() yields Transaction<SignatureEnabled, Proof, PreBinding> = the "unbound"
  // stage submitViaBalancer ships.
  if (wallet.kind === "extension") {
    const cp = buildConnectorProviders(wallet, cfg);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const psp = cp.privateStateProvider as any;
    psp.setContractAddress?.(cfg.contractAddress);
    await psp.set(TS_PSID, {});
    const compiledContract = compileTokenswapContract();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const callData: any = await createUnprovenCallTx(cp as never, {
      compiledContract, circuitId, contractAddress: cfg.contractAddress, privateStateId: TS_PSID, args,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    const proven = await cp.prove(callData.private.unprovenTx);
    const txHash = await submitViaBalancer(proven);
    return { txHash };
  }
  const { providers, callData } = await buildCall(wallet, cfg, circuitId, args);
  const unproven = callData.private.unprovenTx;
  const proven = await providers.proofProvider.proveTx(unproven);
  const txHash = await submitViaBalancer(proven);
  return { txHash };
}

export async function mintShielded(wallet: ConnectedWallet, cfg: SwapCfg, amount: bigint): Promise<{ txHash: string }> {
  return mintSelfContained(wallet, cfg, "mintShielded", [amount, walletCoinPk(wallet)]);
}

export async function mintUnshielded(wallet: ConnectedWallet, cfg: SwapCfg, amount: bigint): Promise<{ txHash: string }> {
  return mintSelfContained(wallet, cfg, "mintUnshielded", [amount, { bytes: walletUserAddress(wallet) }]);
}

/** unshield(coin, amount, recipient) — spend a shielded TOKENX coin; the contract receives
    the WHOLE coin (receiveShielded) and mints the same value back as unshielded (a 1:1
    swap). We fold the shielded input into segment 0 (like the presale buy's NIGHT input).
    The coin is encoded into the Compact ABI form via encodeShieldedCoinInfo (color/nonce
    as raw bytes, not the wallet's hex strings). */
export async function unshield(wallet: ConnectedWallet, cfg: SwapCfg, amount: bigint): Promise<{ txHash: string; imbalances: { token: string } }> {
  const TOKENX_COLOR = tokenXColor(cfg.contractAddress);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const wr = wallet.walletResult as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const facade = wallet.walletFacade as any;

  // Find a shielded TOKENX coin to spend (>= the requested amount); the contract consumes
  // the whole coin and mints its full value back, so the swap is 1:1 on that coin.
  const { localState, coin } = await findCoinAtLeast(facade, TOKENX_COLOR, amount);
  const fullValue = coin.value as bigint;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const coinInfo = encodeShieldedCoinInfo({ type: coin.type, nonce: coin.nonce, value: fullValue } as any);

  const { providers, callData } = await buildCall(wallet, cfg, "unshield", [coinInfo, fullValue, { bytes: walletUserAddress(wallet) }]);
  // Use the SDK-built tx DIRECTLY (it already carries the contract's unshielded mint
  // output — re-assembling from scratch would drop it → EffectsCheckFailure). We only
  // need to add the shielded coin input that receiveShielded consumes.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const unproven: any = callData.private.unprovenTx;
  const [, tokInput] = localState.spend(wr.zswapSecretKeys, coin, SEGMENT);
  const inputOffer = ZswapOffer.fromInput(tokInput, TOKENX_COLOR, fullValue);
  unproven.guaranteedOffer = unproven.guaranteedOffer ? unproven.guaranteedOffer.merge(inputOffer) : inputOffer;

  const seg = checkImbalances(unproven, SEGMENT, TOKENX_COLOR, TOKENX_COLOR);
  const proven = await providers.proofProvider.proveTx(unproven);
  const txHash = await submitViaBalancer(proven);
  return { txHash, imbalances: { token: seg.a.toString() } };
}

/** SHIELD is a 2-step escrow (unshielded → shielded):
 *
 *   depositForShield — spend an unshielded TOKENX UTXO into the contract under a commitment
 *                      to a fresh secret. This is the only step with an unshielded input.
 *   claimShield      — reveal the secret; the contract mints the escrowed amount SHIELDED.
 *                      No unshielded input → rides the balancer like a plain mint.
 *
 * Splitting decouples the (reliable, balancer-friendly) shielded mint from the unshielded
 * spend. The browser computes the commitment with the contract's OWN pure circuit so it
 * matches what claimShield recomputes on-chain.
 */

/** The wallet's current DUST balance (time-dependent — dust generates over blocks). */
async function walletDustBalance(wallet: ConnectedWallet): Promise<bigint> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const st = await firstValue<any>((wallet.walletFacade as any).state());
  try {
    return (st?.dust?.walletBalance?.(new Date()) ?? st?.dust?.balance?.(new Date()) ?? 0n) as bigint;
  } catch {
    return 0n;
  }
}

/** Ensure the wallet holds DUST to self-submit. Browser buyer wallets have none, so the
    operator provisions it by seed (fund unshielded NIGHT → register for dust → wait); we
    then poll until this wallet has synced the freshly-generated dust. */
async function ensureWalletDust(wallet: ConnectedWallet): Promise<void> {
  if ((await walletDustBalance(wallet)) > 0n) return;
  const res = await fetch("/api/tokenswap/provision-dust", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ seed: wallet.seed }),
  });
  if (!res.ok) throw new Error(`provision-dust ${res.status}: ${(await res.text()).slice(0, 200)}`);
  // The operator blocks until dust has accrued on-chain; poll until this wallet syncs it.
  for (let i = 0; i < 90; i++) {
    if ((await walletDustBalance(wallet)) > 0n) return;
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error("dust provisioned on-chain but not yet synced to the wallet — retry the deposit");
}

/** Step 1 — deposit `amount` unshielded TOKENX under commitmentOf(secret). Returns the
    secret (hex) for the UI to pass to claimShield.

    SELF-SUBMIT path (this phase): the balancer drops user unshielded-spend signatures, so
    the deposit goes through midnight-js submitCallTx — the wallet's own facade balances the
    tx (adds the unshielded input for receiveUnshielded + DUST for fees), signs the unshielded
    spend (signRecipe → unshieldedKeystore), finalizes (binds) and submits straight to the
    node. No external balancer touches the signature. The wallet needs DUST first, which the
    operator provisions for its seed (ensureWalletDust). */
export async function depositForShield(wallet: ConnectedWallet, cfg: SwapCfg, amount: bigint): Promise<{ txHash: string; secret: string }> {
  // Fresh secret + the matching commitment (the contract's own pure hash, so it agrees).
  const secret = crypto.getRandomValues(new Uint8Array(32));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const commitment: Uint8Array = (TokenswapContract as any).pureCircuits.commitmentOf(secret);

  const providers = buildBrowserProviders(wallet, cfg);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const psp = providers.privateStateProvider as any;
  psp.setContractAddress?.(cfg.contractAddress);
  await psp.set(TS_PSID, {});
  const compiledContract = compileTokenswapContract();

  await ensureWalletDust(wallet); // self-submit pays fees in DUST

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const res: any = await submitCallTx(providers as never, {
    compiledContract,
    circuitId: "depositForShield",
    contractAddress: cfg.contractAddress,
    privateStateId: TS_PSID,
    args: [commitment, amount],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  const txHash = String(res?.public?.txHash ?? res?.public?.txId ?? "(submitted to node)");
  return { txHash, secret: bytesToHex(secret) };
}

/** Step 2 — reveal the secret; the contract mints the escrowed amount SHIELDED to us. No
    unshielded input, so this is a self-contained mint: build → prove → balancer. */
export async function claimShield(wallet: ConnectedWallet, cfg: SwapCfg, secretHex: string): Promise<{ txHash: string }> {
  const secret = hexToBytes(secretHex, 32);
  const { providers, callData } = await buildCall(wallet, cfg, "claimShield", [secret, walletCoinPk(wallet)]);
  const proven = await providers.proofProvider.proveTx(callData.private.unprovenTx);
  const txHash = await submitViaBalancer(proven);
  return { txHash };
}
