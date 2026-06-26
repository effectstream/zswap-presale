// Read a connected wallet's on-chain shielded balances directly from its facade —
// NIGHT plus the TOKENX color of a specific presale contract. This is how the
// chain-only app shows real holdings (no operator/harness state needed).

import { firstValue, NIGHT_COLOR, tokenXColor } from "../core/index.ts";
import type { ConnectedWallet } from "./wallet.ts";

const norm = (t: string) => t.replace(/^0x/, "").toLowerCase();

/** Look up a color's balance in a connector's getShieldedBalances() record (0x-insensitive). */
function balOf(balances: Record<string, unknown>, color: string): bigint {
  const want = norm(color);
  for (const [k, v] of Object.entries(balances ?? {})) {
    if (norm(k) === want) return BigInt(v as any);
  }
  return 0n;
}

/** Sum the wallet's NIGHT + the given contract's TOKENX from its live facade state. */
export async function readHoldings(
  wallet: ConnectedWallet,
  contractAddress: string,
): Promise<{ night: bigint; tokens: bigint }> {
  // Extension wallet: read balances via the connector (no facade/secret keys exposed).
  if (wallet.kind === "extension") {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api = wallet.connectorApi as any;
    const bal = (await api.getShieldedBalances()) as Record<string, unknown>;
    return { night: balOf(bal, NIGHT_COLOR), tokens: balOf(bal, tokenXColor(contractAddress)) };
  }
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

/** Read the wallet's NIGHT + its TOKENX balance for EACH given contract, in one state
    read. Returns the NIGHT total and a {contractAddress → tokens} map (only > 0). */
export async function readHoldingsAcross(
  wallet: ConnectedWallet,
  contractAddresses: string[],
): Promise<{ night: bigint; tokens: Record<string, bigint> }> {
  // Extension wallet: balances via the connector.
  if (wallet.kind === "extension") {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api = wallet.connectorApi as any;
    const bal = (await api.getShieldedBalances()) as Record<string, unknown>;
    const tokens: Record<string, bigint> = {};
    for (const addr of contractAddresses) {
      const sum = balOf(bal, tokenXColor(addr));
      if (sum > 0n) tokens[addr] = sum;
    }
    return { night: balOf(bal, NIGHT_COLOR), tokens };
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const facade = wallet.walletFacade as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const state = await firstValue<any>(facade.state());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const coins: any[] = state?.shielded?.availableCoins ?? [];
  let night = 0n;
  for (const c of coins) if (c.coin.type === NIGHT_COLOR) night += c.coin.value as bigint;
  const tokens: Record<string, bigint> = {};
  for (const addr of contractAddresses) {
    const color = tokenXColor(addr);
    let sum = 0n;
    for (const c of coins) if (c.coin.type === color) sum += c.coin.value as bigint;
    if (sum > 0n) tokens[addr] = sum;
  }
  return { night, tokens };
}
