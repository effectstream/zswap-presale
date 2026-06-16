// On-demand read + decode of a ZSwapPresale contract's ledger straight from the
// indexer — no wallet, no STM primitive. Used to (a) VALIDATE a user-submitted
// contract address (POST /api/contracts) and (b) refresh tracked contracts in the
// poller. Mirrors the frontend's `readContractLedger`
// (packages/frontend/src/client/providers.ts): queryContractState → PreorderContract.ledger.

import { setNetworkId } from "@midnight-ntwrk/midnight-js-network-id";
import { indexerPublicDataProvider } from "@midnight-ntwrk/midnight-js-indexer-public-data-provider";
import { midnightNetworkConfig } from "@effectstream/midnight-contracts/midnight-env";
import * as PreorderContract from "@midnight-preorder/contract-preorder/contract";

export interface CampaignFields {
  price: bigint;
  targetTokens: bigint;
  threshold90: bigint;
  tokensSold: bigint;
  nightReceived: bigint;
  exchangeCount: bigint;
  cancelCount: bigint;
  nightMode: number; // 0=locked (pump.fun) 1=released
  vaultValue: bigint;
  status: "open" | "locked";
  tokenName: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let provider: any = null;
function getProvider() {
  if (!provider) {
    setNetworkId(midnightNetworkConfig.id as never);
    provider = indexerPublicDataProvider(midnightNetworkConfig.indexer, midnightNetworkConfig.indexerWS);
  }
  return provider;
}

const big = (v: unknown): bigint => {
  try {
    return typeof v === "bigint" ? v : BigInt(v as number | string);
  } catch {
    return 0n;
  }
};

/**
 * Read + decode a contract's presale ledger. Returns null when the contract isn't
 * deployed or doesn't decode to a ZSwapPresale ledger — that null IS the validation.
 */
export async function readCampaignFor(address: string): Promise<CampaignFields | null> {
  try {
    const state = await getProvider().queryContractState(address);
    if (!state) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const l = PreorderContract.ledger(state.data) as any;
    // A non-presale contract won't expose these — treat as invalid.
    if (l == null || l.price == null || l.targetTokens == null || l.tokensSold == null) return null;
    let vaultValue = 0n;
    try {
      vaultValue = big(l.nightVault?.value);
    } catch {
      /* vault optional */
    }
    return {
      price: big(l.price),
      targetTokens: big(l.targetTokens),
      threshold90: big(l.threshold90),
      tokensSold: big(l.tokensSold),
      nightReceived: big(l.nightReceived),
      exchangeCount: big(l.exchangeCount),
      cancelCount: big(l.cancelCount),
      nightMode: Number(l.nightMode ?? 0n),
      vaultValue,
      status: Number(l.status) === 1 ? "locked" : "open",
      tokenName: typeof l.tokenName === "string" ? l.tokenName : "",
    };
  } catch {
    // Not deployed / not a presale / indexer hiccup → invalid for tracking.
    return null;
  }
}

/** Map decoded fields → UpsertCampaign params (numerics as strings, counts as numbers). */
export function campaignUpsertParams(address: string, c: CampaignFields, updatedHeight = 0) {
  return {
    contract_address: address,
    price: c.price.toString(),
    target_tokens: c.targetTokens.toString(),
    threshold90: c.threshold90.toString(),
    status: c.status,
    night_mode: c.nightMode,
    tokens_sold: c.tokensSold.toString(),
    night_received: c.nightReceived.toString(),
    exchange_count: Number(c.exchangeCount),
    cancel_count: Number(c.cancelCount),
    vault_value: c.vaultValue.toString(),
    token_name: c.tokenName,
    updated_height: updatedHeight,
  };
}
