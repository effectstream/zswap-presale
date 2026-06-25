// On-demand read + decode of a ZSwapPresale contract's ledger straight from the
// indexer — no wallet, no STM primitive. Used to (a) VALIDATE a user-submitted
// contract address (POST /api/contracts) and (b) refresh tracked contracts in the
// poller. Mirrors the frontend's `readContractLedger`
// (packages/frontend/src/client/providers.ts): queryContractState → PreorderContract.ledger.

import { midnightNetworkConfig } from "@effectstream/midnight-contracts/midnight-env";
import { queryLedger } from "@midnight-preorder/engine/core";

export interface CampaignFields {
  price: bigint;
  decimals: number;
  scale: bigint;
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
  tokenSymbol: string;
}

const indexerCfg = {
  indexer: midnightNetworkConfig.indexer,
  indexerWS: midnightNetworkConfig.indexerWS,
  networkId: midnightNetworkConfig.id as string,
};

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
    // queryLedger returns the decoded ledger record, or null when the contract isn't
    // deployed / doesn't decode to a presale ledger — that null IS the validation.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const l = (await queryLedger(indexerCfg, address)) as any;
    if (!l) return null;
    let vaultValue = 0n;
    try {
      vaultValue = big(l.nightVault?.value);
    } catch {
      /* vault optional */
    }
    return {
      price: big(l.price),
      decimals: Number(l.decimals ?? 0n),
      scale: big(l.scale ?? 1n),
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
      tokenSymbol: typeof l.tokenSymbol === "string" ? l.tokenSymbol : "",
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
    token_symbol: c.tokenSymbol,
    updated_height: updatedHeight,
  };
}
