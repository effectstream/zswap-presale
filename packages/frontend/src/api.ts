// Typed fetch client for the preorder test-harness HTTP API.
//
// Everything is same-origin under /api — in dev/preview Vite proxies /api to the
// harness (default http://127.0.0.1:3340; see vite.config.ts). The client never
// talks to a blockchain node directly.

import type {
  Campaign,
  CampaignStatus,
  CreateWalletBody,
  DeployBody,
  DeployResult,
  FundWalletBody,
  HarnessState,
  Offer,
  OffersBuildBody,
  OffersBuildResult,
  ProgressEvent,
  Redemption,
  RedeemBody,
  RedeemResult,
  Settlement,
  SettleResult,
  Wallet,
  WalletsBatchBody,
  WalletsBatchResult,
} from "./types";

const BASE = "/api";

// ── Harness → typed-state normalization ──────────────────────────────────────
// The harness serializes every bigint as a string, the campaign status as a NAME
// ("open"/"complete"/"failed"), and each settlement/redemption `buyers` field as
// the wallet-id ARRAY. The UI types (and components) model numbers, a 0|1|2 status
// code, and a buyer COUNT. Coerce once here so the rest of the app sees the shapes
// it declares — otherwise `status === 1` (redeem unlock) and the status badge break,
// and `{buyers}` renders "w1w2…" instead of a count. Number() is safe for this
// template's value ranges; a very large master balance rounds but never crashes.
function num(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}
const STATUS_CODE: Record<string, CampaignStatus> = { open: 0, complete: 1, failed: 2 };
function statusCode(v: unknown): CampaignStatus {
  if (v === 0 || v === 1 || v === 2) return v;
  if (typeof v === "string") {
    const s = v.toLowerCase();
    if (s in STATUS_CODE) return STATUS_CODE[s];
    const n = Number(v);
    if (n === 0 || n === 1 || n === 2) return n as CampaignStatus;
  }
  return 0;
}
/** settlement/redemption `buyers`: the harness sends an id array; the UI wants a count. */
function count(v: unknown): number {
  return Array.isArray(v) ? v.length : num(v);
}
/** timestamps: harness sends ISO strings (settlements) or ms numbers — normalize to ms. */
function ms(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const t = Date.parse(v);
    if (Number.isFinite(t)) return t;
  }
  return 0;
}
function optName(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v : undefined;
}

function normalizeState(raw: any): HarnessState {
  const c = raw?.campaign;
  const campaign: Campaign | null = c
    ? {
        price: num(c.price),
        targetTickets: num(c.targetTickets),
        ticketsMinted: num(c.ticketsMinted),
        nightReceived: num(c.nightReceived),
        settlements: num(c.settlements),
        ticketsRedeemed: num(c.ticketsRedeemed),
        status: statusCode(c.status),
        vaultValue: num(c.vaultValue),
        ticketName: optName(c.ticketName),
        tokenName: optName(c.tokenName),
      }
    : null;
  const wallets: Wallet[] = Array.isArray(raw?.wallets)
    ? raw.wallets.map((w: any) => ({
        id: String(w.id),
        label: String(w.label ?? w.id),
        role: w.role,
        shieldedAddress: String(w.shieldedAddress ?? ""),
        night: num(w.night),
        tickets: num(w.tickets),
        tokens: num(w.tokens),
        ...(w.hasDust !== undefined ? { hasDust: !!w.hasDust } : {}),
      }))
    : [];
  const offers: Offer[] = Array.isArray(raw?.offers)
    ? raw.offers.map((o: any) => ({
        id: String(o.id),
        walletId: String(o.walletId),
        tickets: num(o.tickets),
        night: num(o.night),
        kind: o.kind,
        status: o.status,
      }))
    : [];
  const settlements: Settlement[] = Array.isArray(raw?.settlements)
    ? raw.settlements.map((s: any) => ({
        id: String(s.id),
        buyers: count(s.buyers),
        totalToken: num(s.totalToken),
        totalNight: num(s.totalNight),
        blockHash: String(s.blockHash ?? ""),
        at: ms(s.at),
      }))
    : [];
  const redemptions: Redemption[] = Array.isArray(raw?.redemptions)
    ? raw.redemptions.map((r: any) => ({
        id: String(r.id),
        buyers: count(r.buyers),
        totalTicket: num(r.totalTicket),
        blockHash: String(r.blockHash ?? ""),
        at: ms(r.at),
      }))
    : [];
  return {
    contractAddress: raw?.contractAddress ?? null,
    campaign,
    wallets,
    offers,
    settlements,
    redemptions,
  };
}

/** Thrown for any non-2xx response or network failure; carries an HTTP status when known. */
export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(
  path: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<T> {
  const { timeoutMs = 15_000, ...rest } = init ?? {};
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...rest,
      signal: rest.signal ?? AbortSignal.timeout(timeoutMs),
      headers: {
        Accept: "application/json",
        ...(rest.body ? { "Content-Type": "application/json" } : {}),
        ...rest.headers,
      },
    });
  } catch (err) {
    // Network error / harness down / timeout.
    const reason = err instanceof Error ? err.message : String(err);
    throw new ApiError(`Cannot reach harness at ${BASE}${path} (${reason})`, 0);
  }

  if (!res.ok) {
    let detail = "";
    try {
      detail = (await res.text()).slice(0, 500);
    } catch {
      /* ignore body read errors */
    }
    throw new ApiError(
      `${res.status} ${res.statusText}${detail ? ` — ${detail}` : ""}`,
      res.status,
    );
  }

  // Some action endpoints may legitimately return an empty body.
  const text = await res.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(`Invalid JSON from ${path}`, res.status);
  }
}

function post<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method: "POST",
    body: JSON.stringify(body ?? {}),
    // Mutations (deploy / wallets-batch / fund / settle / redeem) run real ZK proving
    // and on-chain submission server-side and can take from tens of seconds to minutes
    // for large batches. The default 15s read timeout would abort a *successful* op and
    // surface a spurious "signal timed out" error. Use a long ceiling so the client
    // waits for completion (the button shows "Working…"; /api/state polling reflects
    // progress meanwhile). Still bounded so a genuinely dead harness doesn't hang forever.
    timeoutMs: 600_000,
  });
}

export const api = {
  /** GET /api/state — full lifecycle snapshot (polled). Normalized to the UI shapes. */
  async getState(signal?: AbortSignal): Promise<HarnessState> {
    const raw = await request<unknown>("/state", { signal, timeoutMs: 5_000 });
    return normalizeState(raw);
  },

  /** POST /api/deploy — deploy the campaign contract. */
  deploy(body: DeployBody): Promise<DeployResult> {
    return post<DeployResult>("/deploy", body);
  },

  /** POST /api/wallets/batch — create + fund N buyer wallets with random intended ticket counts. */
  walletsBatch(body: WalletsBatchBody): Promise<WalletsBatchResult> {
    return post<WalletsBatchResult>("/wallets/batch", body);
  },

  /** POST /api/wallets — create one (or N) wallet(s). */
  createWallet(body: CreateWalletBody = {}): Promise<unknown> {
    return post<unknown>("/wallets", body);
  },

  /** POST /api/wallets/:id/fund — top a wallet up with NIGHT. */
  fundWallet(id: string, body: FundWalletBody): Promise<unknown> {
    return post<unknown>(`/wallets/${encodeURIComponent(id)}/fund`, body);
  },

  /** POST /api/offers/build — build ZSwap offers for the given (or all) buyers. */
  buildOffers(body: OffersBuildBody = {}): Promise<OffersBuildResult> {
    return post<OffersBuildResult>("/offers/build", body);
  },

  /** POST /api/settle — settle all pending offers in ≤16-buyer batches. */
  async settle(): Promise<SettleResult> {
    const raw = await post<any>("/settle", {});
    return {
      batches: (Array.isArray(raw?.batches) ? raw.batches : []).map((b: any) => ({
        // Like /api/state, the harness returns buyers as the wallet-id ARRAY and the
        // totals as strings; the UI wants a buyer COUNT and numbers.
        buyers: count(b.buyers),
        totalToken: num(b.totalToken),
        totalNight: num(b.totalNight),
        blockHash: String(b.blockHash ?? ""),
      })),
    };
  },

  /** POST /api/redeem — redeem tickets→tokens (campaign must be complete). */
  async redeem(body: RedeemBody = {}): Promise<RedeemResult> {
    const raw = await post<any>("/redeem", body);
    return {
      batches: (Array.isArray(raw?.batches) ? raw.batches : []).map((b: any) => ({
        buyers: count(b.buyers),
        totalTicket: num(b.totalTicket),
        blockHash: String(b.blockHash ?? ""),
      })),
    };
  },
};

/**
 * Subscribe to the harness SSE progress stream (GET /api/events). Optional — the
 * dashboard works without it (it polls /api/state). Returns an unsubscribe fn.
 */
export function subscribeEvents(
  onEvent: (e: ProgressEvent) => void,
  onError?: (e: Event) => void,
): () => void {
  let source: EventSource | null = null;
  try {
    source = new EventSource(`${BASE}/events`);
  } catch {
    return () => {};
  }
  const handleMessage = (ev: MessageEvent) => {
    try {
      onEvent(JSON.parse(ev.data) as ProgressEvent);
    } catch {
      onEvent({ type: "raw", msg: String(ev.data) });
    }
  };
  source.onmessage = handleMessage;
  if (onError) source.onerror = onError;
  return () => {
    source?.close();
  };
}
