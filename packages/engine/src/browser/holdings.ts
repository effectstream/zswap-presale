// Read a connected wallet's on-chain shielded balances directly from its facade —
// NIGHT plus the TOKENX color of a specific presale contract. This is how the
// chain-only app shows real holdings (no operator/harness state needed).

import { firstValue, NIGHT_COLOR, tokenXColor } from "../core/index.ts";
import type { ConnectedWallet } from "./wallet.ts";

/** Sum the wallet's NIGHT + the given contract's TOKENX from its live facade state. */
export async function readHoldings(
  wallet: ConnectedWallet,
  contractAddress: string,
): Promise<{ night: bigint; tokens: bigint }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const facade = wallet.walletFacade as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const state = await firstValue<any>(facade.state());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const coins: any[] = state?.shielded?.availableCoins ?? [];
  const TOKENX = tokenXColor(contractAddress);
  let night = 0n;
  let tokens = 0n;
  for (const c of coins) {
    if (c.coin.type === NIGHT_COLOR) night += c.coin.value as bigint;
    if (c.coin.type === TOKENX) tokens += c.coin.value as bigint;
  }
  return { night, tokens };
}
