/**
 * state.ts — assemble the GET /api/state response (ZSwap presale).
 *
 * The campaign block is read fresh from chain (cached into the store) and is the
 * authoritative numbers the frontend renders. Per-wallet balances are read from
 * each wallet's live state (NIGHT + TOKENX). Offers/exchanges/cancels/withdrawals
 * come straight from the store.
 */

import { store } from "./store.ts";
import { tokenXColor, readOnChainCampaign, NIGHT_COLOR, readShieldedBalance } from "./midnight.ts";
import { getMasterProviders } from "./wallet-manager.ts";

const STATUS_NAME = ["open", "locked"] as const;
const NIGHT_MODE_NAME = ["locked", "released"] as const;

// POSTed buyer offers now live in the sync node's durable table (DA ingestion), not the
// operator's in-memory store. Fetch them (display fields only) so the dashboard still shows
// them. Degrades to [] if the node is unreachable. Same env var the batcher/validator use.
const NODE_BASE = process.env["NODE_LIVENESS_BASE"] ?? process.env["SYNC_URL"] ?? "http://127.0.0.1:9999";

async function fetchNodePendingForDisplay(
  contractAddress: string,
): Promise<Array<{ id: string; tokens: string; night: string }>> {
  try {
    const res = await fetch(
      `${NODE_BASE}/api/offers/pending?contract=${encodeURIComponent(contractAddress)}`,
      { signal: AbortSignal.timeout(4_000) },
    );
    if (!res.ok) return [];
    const rows: any[] = await res.json();
    return rows.map((r) => ({ id: String(r.id), tokens: String(r.tokens), night: String(r.night) }));
  } catch {
    return [];
  }
}

export interface StateResponse {
  contractAddress: string;
  campaign: {
    price: string;
    targetTokens: string;
    threshold90: string;
    tokensSold: string;
    nightReceived: string;
    status: string; // "open" | "locked"
    exchangeCount: string;
    cancelCount: string;
    nightMode: string; // "locked" | "released"
    tokenName: string;
    vaultValue: string;
  } | null;
  wallets: Array<{
    id: string;
    label: string;
    role: string;
    shieldedAddress: string;
    night: string;
    tokens: string;
    /** funders/master only: whether the wallet holds DUST (can submit/pay fees) */
    hasDust?: boolean;
  }>;
  offers: Array<{ id: string; walletId: string; tokens: string; night: string; kind: string; status: string }>;
  exchanges: Array<{ id: string; buyers: string[]; totalToken: string; totalNight: string; blockHash: string; at: string }>;
  cancels: Array<{ id: string; buyers: string[]; totalToken: string; totalNight: string; blockHash: string; at: string }>;
  withdrawals: Array<{ id: string; totalNight: string; blockHash: string; at: string }>;
}

/**
 * Build the full state snapshot. `refreshChain` re-reads the on-chain campaign
 * (default true); pass false to serve the last cached campaign for a fast path.
 */
export async function buildState(refreshChain = true): Promise<StateResponse> {
  const contractAddress = store.contractAddress;
  const TOKENX_COLOR = contractAddress ? tokenXColor(contractAddress) : null;

  // Campaign: read fresh (cheap indexer query) unless told not to.
  if (refreshChain && contractAddress) {
    try {
      const providers = await getMasterProviders();
      const c = await readOnChainCampaign(providers, contractAddress);
      if (c) store.campaign = c;
    } catch {
      /* fall back to cached campaign */
    }
  }

  const campaign = store.campaign
    ? {
        price: store.campaign.price.toString(),
        targetTokens: store.campaign.targetTokens.toString(),
        threshold90: store.campaign.threshold90.toString(),
        tokensSold: store.campaign.tokensSold.toString(),
        nightReceived: store.campaign.nightReceived.toString(),
        status: STATUS_NAME[store.campaign.status] ?? String(store.campaign.status),
        exchangeCount: store.campaign.exchangeCount.toString(),
        cancelCount: store.campaign.cancelCount.toString(),
        nightMode: NIGHT_MODE_NAME[store.campaign.nightMode] ?? String(store.campaign.nightMode),
        tokenName: store.campaign.tokenName ?? "",
        vaultValue: store.campaign.vaultValue.toString(),
      }
    : null;

  // Per-wallet balances. Read in parallel; tolerate transient read errors.
  const wallets = await Promise.all(
    [...store.wallets.values()].map(async (rec) => {
      let night = 0n;
      let tokens = 0n;
      try {
        const w = rec.handle.result.wallet;
        night = await readShieldedBalance(w, NIGHT_COLOR);
        if (TOKENX_COLOR) tokens = await readShieldedBalance(w, TOKENX_COLOR);
      } catch {
        /* leave zeros on transient read error */
      }
      return {
        id: rec.id,
        label: rec.label,
        role: rec.role,
        shieldedAddress: rec.shieldedAddress,
        night: night.toString(),
        tokens: tokens.toString(),
        ...(rec.role === "funder" || rec.role === "master" ? { hasDust: rec.hasDust ?? false } : {}),
      };
    }),
  );

  const offers = [...store.offers.values()].map((o) => ({
    id: o.id,
    walletId: o.walletId,
    tokens: o.tokens.toString(),
    night: o.night.toString(),
    kind: o.kind,
    status: o.status,
  }));
  // Merge the node's durable POSTed offers (no longer in the operator store) for display.
  if (contractAddress) {
    for (const p of await fetchNodePendingForDisplay(contractAddress)) {
      offers.push({ id: p.id, walletId: `posted-${p.id}`, tokens: p.tokens, night: p.night, kind: "exchange", status: "pending" });
    }
  }

  const exchanges = store.exchanges.map((e) => ({
    id: e.id,
    buyers: e.buyers,
    totalToken: e.totalToken.toString(),
    totalNight: e.totalNight.toString(),
    blockHash: e.blockHash,
    at: e.at,
  }));

  const cancels = store.cancels.map((c) => ({
    id: c.id,
    buyers: c.buyers,
    totalToken: c.totalToken.toString(),
    totalNight: c.totalNight.toString(),
    blockHash: c.blockHash,
    at: c.at,
  }));

  const withdrawals = store.withdrawals.map((x) => ({
    id: x.id,
    totalNight: x.totalNight.toString(),
    blockHash: x.blockHash,
    at: x.at,
  }));

  return { contractAddress, campaign, wallets, offers, exchanges, cancels, withdrawals };
}
