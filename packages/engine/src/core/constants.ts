// Isomorphic constants shared by the browser buyer flow and the Node operator service.
// Imports @midnight-ntwrk/ledger-v8 (WASM), which runs in both environments.

import { shieldedToken, rawTokenType } from "@midnight-ntwrk/ledger-v8";

/** The guaranteed segment — the load-bearing "construct in segment 0" invariant. */
export const SEGMENT = 0;

/** Private-state id for the presale contract's witness state. */
export const PRESALE_PRIVATE_STATE_ID = "presale-private-state";

/** Private-state id for the tokenswap (faucet) contract — no witnesses, empty state. */
export const TOKENSWAP_PRIVATE_STATE_ID = "tokenswap-private-state";

/**
 * The token-domain separator the tokenswap contract is deployed with. Its TOKENX
 * color is rawTokenType(this, tokenswapAddress) — the SAME 0x08×32 convention as the
 * presale, so `tokenXColor(tokenswapAddress)` yields the swap token's color.
 */
export const TOKENSWAP_DOMAIN: Uint8Array = new Uint8Array(32).fill(0x08);

/** NIGHT's raw token color. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const NIGHT_COLOR: any = (shieldedToken() as any).raw;

/** TOKENX color for a given contract = rawTokenType(0x08×32 domain, contract). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const tokenXColor = (contractAddress: string): any =>
  rawTokenType(new Uint8Array(32).fill(0x08), contractAddress);
