// Node provider stack (prove / balance / submit / read) for a wallet — wraps the
// effectstream node providers. Used by the operator service's exchange/cancel/withdraw.

import { configureMidnightNodeProviders, type WalletResult } from "@effectstream/midnight-contracts";
import { networkUrls, PRIVATE_STATE_STORE, MANAGED_DIR } from "./config.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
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
