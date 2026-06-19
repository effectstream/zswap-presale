// Hand-built SHIELDED NIGHT transfer: the master/genesis wallet → an external shielded
// coin-key (e.g. a connected Lace wallet) on undeployed.
//
// Why not wallet.transferTransaction({type:"shielded", …})? That needs a version-specific
// ShieldedAddress OBJECT — the wallet runs on zswap@4.0.0 / wallet-sdk-address-format@2.0.0,
// and handing it a 3.1.0-decoded address fails with "Failed to process desired outputs".
// Instead we build the zswap output directly at the ledger-v8 layer from the recipient's raw
// coin + encryption public keys (hex), decoded from the bech32m address — the SAME primitives
// the verified buyer offer uses (createShieldedCoinInfo + ZswapOutput.new + ZswapOffer). The
// master spends one shielded NIGHT coin → an output to the recipient + change back to itself;
// NIGHT nets to 0 (input == sent + change), so the balancer only adds the DUST fee, binds, and
// submits. Native shielded NIGHT color = nativeToken() = 32 zero bytes (== NIGHT_COLOR here).

import * as Rx from "rxjs";
import {
  SEGMENT,
  NIGHT_COLOR,
  createShieldedCoinInfo,
  waitForShieldedSync,
  waitForDust,
  ZswapOutput,
  ZswapOffer,
  Transaction,
  type RawTokenType,
} from "./midnight.ts";
import { getMaster, getMasterProviders } from "./wallet-manager.ts";
import { emit } from "./events.ts";

/** The smallest synced shielded coin of `color` worth >= `min` (spent with change). Mirrors
 *  findExactCoin's state access (state.shielded.{state.state, availableCoins}). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function findCoinAtLeast(wallet: any, color: RawTokenType, min: bigint): Promise<{ localState: any; coin: any }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const state: any = await Rx.firstValueFrom(wallet.state());
  const localState = state?.shielded?.state?.state;
  if (!localState) throw new Error("could not read ZswapLocalState (state.shielded.state.state)");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const available: any[] = state?.shielded?.availableCoins ?? [];
  const matches = available
    .filter((c) => c.coin.type === color && (c.coin.value as bigint) >= min)
    .sort((a, b) => ((a.coin.value as bigint) < (b.coin.value as bigint) ? -1 : 1));
  const chosen = matches[0];
  if (!chosen) {
    const total = available.filter((c) => c.coin.type === color).reduce((s, c) => s + (c.coin.value as bigint), 0n);
    throw new Error(`master has no shielded coin >= ${min} of color ${color} (total available ${total})`);
  }
  return { localState, coin: chosen.coin };
}

/**
 * Send `night` base units of native SHIELDED NIGHT from the master wallet to `shieldedAddressBech32`
 * (a bech32m "mn_shield-addr_…"). Returns the submitted tx hash. Slow (master shielded-sync +
 * prove + balancer submit) — callers should run it fire-and-forget.
 */
export async function fundShieldedNight(shieldedAddressBech32: string, night: bigint): Promise<string> {
  if (night <= 0n) throw new Error("night must be > 0");
  const master = await getMaster();
  const providers = await getMasterProviders();
  const w = master.handle.result.wallet;
  const sk = master.handle.result.zswapSecretKeys;

  // Recipient's coin + encryption public keys (hex) from the bech32m shielded address. The
  // 3.1.0 decode is fine HERE — we only read the raw keys; we never hand the address object to
  // the wallet's transferTransaction (which is where the version clash bites).
  const { ShieldedAddress, MidnightBech32m } = await import("@midnight-ntwrk/wallet-sdk-address-format");
  const addr = MidnightBech32m.parse(shieldedAddressBech32).decode(ShieldedAddress, "undeployed");
  const recipientCpk: string = addr.coinPublicKey.toHexString();
  const recipientEpk: string = addr.encryptionPublicKey.toHexString();

  await waitForShieldedSync(w);
  const { localState, coin } = await findCoinAtLeast(w, NIGHT_COLOR, night);
  const coinValue = coin.value as bigint;
  const [, nightInput] = localState.spend(sk, coin, SEGMENT);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let legs: any = ZswapOffer.fromInput(nightInput, NIGHT_COLOR, coinValue);

  // Output: `night` shielded NIGHT to the recipient's coin-key.
  const sendCoin = createShieldedCoinInfo(NIGHT_COLOR, night);
  const recipientOutput = ZswapOutput.new(sendCoin, SEGMENT, recipientCpk, recipientEpk);
  legs = legs.merge(ZswapOffer.fromOutput(recipientOutput, NIGHT_COLOR, night));

  // Change back to master so NIGHT nets to 0 in segment 0.
  const change = coinValue - night;
  if (change > 0n) {
    const changeCoin = createShieldedCoinInfo(NIGHT_COLOR, change);
    const changeOutput = ZswapOutput.new(changeCoin, SEGMENT, sk.coinPublicKey, sk.encryptionPublicKey);
    legs = legs.merge(ZswapOffer.fromOutput(changeOutput, NIGHT_COLOR, change));
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const unproven: any = Transaction.fromParts("undeployed", legs, undefined, undefined);
  emit("fund", `fund-shielded: master → ${shieldedAddressBech32.slice(0, 24)}… (${night} shielded NIGHT; change ${change})`);
  const proven = await providers.proofProvider.proveTx(unproven);
  // Submit via the master wallet directly — NOT the balancer. A standalone transfer has no
  // contract-call segment, and the balancer rejects it with "No segments found in the provided
  // transaction". So bind, balance DUST-only (the master pays the fee), sign the DUST spend with
  // the unshielded keystore, finalize, and submit — the gate.ts settlement-submit pattern.
  const bound = proven.bind();
  const ttl = new Date(Date.now() + 10 * 60_000);
  // Ensure the master has regenerated DUST to pay the fee — the funder-pool bootstrap (and
  // other master ops) can deplete it right after a restart. Mirrors gate.ts's submit guard.
  await waitForDust(w);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mw: any = w;
  const recipe = await mw.balanceFinalizedTransaction(
    bound,
    { shieldedSecretKeys: sk, dustSecretKey: master.handle.result.dustSecretKey },
    { ttl, tokenKindsToBalance: ["dust"] },
  );
  const signed = await mw.signRecipe(recipe, (payload: Uint8Array) =>
    master.handle.result.unshieldedKeystore.signData(payload),
  );
  const finalized = await mw.finalizeRecipe(signed);
  const txId: string = await mw.submitTransaction(finalized);
  emit("fund", `fund-shielded: submitted ${txId}`);
  return txId;
}
