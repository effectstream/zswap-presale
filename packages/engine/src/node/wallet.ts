// Node wallet construction — build a full WalletFacade from a seed and derive its
// ShieldedAddress object (the fundable receiver). Shared by the operator service
// (deploy/batch/withdraw + the dev faucet) and the test simulation.

import {
  buildWalletFacade,
  getInitialShieldedState,
  type WalletResult,
} from "@effectstream/midnight-contracts";
import { type NetworkId } from "@midnight-ntwrk/midnight-js-network-id";
import { networkUrls } from "./config.ts";

export interface ManagedWallet {
  result: WalletResult;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  shieldedAddress: any; // ShieldedAddress (receiver for funding)
  shieldedAddressString: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  coinPublicKey: any; // CoinPublicKey
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  encryptionPublicKey: any; // EncPublicKey
}

export async function buildWallet(
  seed: string,
  opts: { dustSerializedState?: string | null } = {},
): Promise<ManagedWallet> {
  // `buildWalletFacade`'s 5th arg restores the DUST wallet from a serialized snapshot (resuming
  // its sync) instead of starting from genesis — the operator caches it so dust (the slow part of
  // its sync) resumes fast on restart. undefined = fresh sync (default / undeployed / tests).
  const result = await buildWalletFacade(
    networkUrls,
    seed,
    networkUrls.id as NetworkId,
    "all",
    opts.dustSerializedState ?? undefined,
  );
  const shielded = await getInitialShieldedState(result.wallet.shielded);
  return {
    result,
    shieldedAddress: shielded.address,
    shieldedAddressString: shielded.address.coinPublicKeyString(),
    coinPublicKey: result.zswapSecretKeys.coinPublicKey,
    encryptionPublicKey: result.zswapSecretKeys.encryptionPublicKey,
  };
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

/** Coerce a ManagedWallet's coinPublicKey to 32 raw bytes. */
export function cpkBytes(handle: ManagedWallet): Uint8Array {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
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
