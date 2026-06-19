// Shared sync-node ("/sync" → :9999) helpers for the multi-presale list. Both the
// harness- and chain-backed PresaleClients delegate here, because the registry of
// tracked contracts lives in the sync-node regardless of how buyers transact:
//   - GET  /sync/api/campaigns          → every campaign the node has indexed
//                                          (the STM-tracked boot contract + POSTed ones)
//   - POST /sync/api/contracts {address} → validate (decode the on-chain ledger) +
//                                          register; the node's poller keeps it fresh.

import type { Campaign, CampaignStatus, NightMode } from "../types";

const SYNC_BASE = "/sync";

/** A campaign row plus its contract address + operator label (the list needs both). */
export interface TrackedCampaign extends Campaign {
  contractAddress: string;
  label?: string;
}

function num(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}
function statusCode(v: unknown): CampaignStatus {
  if (v === 0 || v === 1) return v;
  if (typeof v === "string" && v.toLowerCase() === "locked") return 1;
  return 0; // "open" / anything else
}
function nightModeCode(v: unknown): NightMode {
  if (v === 1) return 1;
  if (typeof v === "string" && v.toLowerCase() === "released") return 1;
  return 0; // 0 / "locked" / pump.fun
}

/** Map a sync-node campaign row (snake_case, see packages/database) to a TrackedCampaign. */
export function mapTrackedCampaign(row: Record<string, unknown> | null | undefined): TrackedCampaign | null {
  if (!row || typeof row.contract_address !== "string") return null;
  const name = typeof row.token_name === "string" && row.token_name.trim() !== "" ? row.token_name : undefined;
  return {
    contractAddress: row.contract_address,
    label: typeof row.label === "string" ? row.label : undefined,
    price: num(row.price),
    targetTokens: num(row.target_tokens),
    threshold90: num(row.threshold90),
    tokensSold: num(row.tokens_sold),
    nightReceived: num(row.night_received),
    status: statusCode(row.status),
    exchangeCount: num(row.exchange_count),
    cancelCount: num(row.cancel_count),
    nightMode: nightModeCode(row.night_mode),
    tokenName: name,
    vaultValue: num(row.vault_value),
  };
}

/** A pending (committed, not-yet-settled) buyer offer from the node's durable table. */
export interface PendingOffer {
  id: string;
  tokens: number;
  night: number;
  buyerAddress?: string;
}

/** Pending offers for a contract (GET /sync/api/offers/pending). Drives the "committed"
 *  progress + the buyer's own committed-tokens line — these are commitments awaiting the
 *  90% batch, so they don't show in the on-chain tokensSold yet. */
export async function listPendingOffers(contractAddress: string, signal?: AbortSignal): Promise<PendingOffer[]> {
  const res = await fetch(`${SYNC_BASE}/api/offers/pending?contract=${encodeURIComponent(contractAddress)}`, {
    headers: { Accept: "application/json" },
    signal,
  });
  if (!res.ok) throw new Error(`pending offers: ${res.status} ${res.statusText}`);
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  return (Array.isArray(rows) ? rows : []).map((r) => ({
    id: String(r.id),
    tokens: num(r.tokens),
    night: num(r.night),
    buyerAddress: typeof r.buyerAddress === "string" ? r.buyerAddress : undefined,
  }));
}

/** List every campaign the sync-node has indexed (boot contract + user-tracked). */
export async function listCampaigns(signal?: AbortSignal): Promise<TrackedCampaign[]> {
  const res = await fetch(`${SYNC_BASE}/api/campaigns`, { headers: { Accept: "application/json" }, signal });
  if (!res.ok) throw new Error(`campaigns: ${res.status} ${res.statusText}`);
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  return (Array.isArray(rows) ? rows : []).map(mapTrackedCampaign).filter((c): c is TrackedCampaign => c !== null);
}

/**
 * Register a contract address to track. The node validates it by decoding the
 * on-chain ledger (a non-presale / undeployed address → 400 INVALID_CONTRACT). On
 * failure we throw a human-readable reason so the form can show it inline.
 */
export async function trackContract(address: string): Promise<TrackedCampaign> {
  const res = await fetch(`${SYNC_BASE}/api/contracts`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ address }),
  });
  const text = await res.text();
  if (!res.ok) {
    let reason = `${res.status} ${res.statusText}`;
    try {
      const j = JSON.parse(text) as { error?: string; reason?: string };
      reason = j.reason ?? j.error ?? reason;
    } catch {
      /* non-JSON body — keep the status line */
    }
    throw new Error(reason);
  }
  const row = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  const mapped = mapTrackedCampaign(row);
  if (!mapped) throw new Error("tracked, but the node returned no campaign");
  return mapped;
}
