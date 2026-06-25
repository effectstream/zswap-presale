// Typed fetch client for the ZSwap-presale test-harness HTTP API.
//
// Everything is same-origin under /api — in dev/preview Vite proxies /api to the
// harness (default http://127.0.0.1:3340; see vite.config.ts). The client never
// talks to a blockchain node directly.

import type {
  Campaign,
  CampaignStatus,
  Cancel,
  CancelBody,
  CancelResult,
  CreateWalletBody,
  DeployBody,
  DeployResult,
  Exchange,
  ExchangeBody,
  ExchangeResult,
  FundWalletBody,
  HarnessState,
  NightMode,
  Offer,
  OffersBuildBody,
  OffersBuildResult,
  ProgressEvent,
  Wallet,
  WalletsBatchBody,
  WalletsBatchResult,
  Withdrawal,
  WithdrawResult,
} from "./types";

const BASE = "/api";

// ── Harness → typed-state normalization ──────────────────────────────────────
// The harness serializes every bigint as a string, the sale status as a NAME
// ("open"/"locked"), the night mode as a NAME ("locked"/"released"), and each
// exchange/cancel `buyers` field as the wallet-id ARRAY. The UI types (and
// components) model numbers, a 0|1 status/mode code, and a buyer COUNT. Coerce once
// here so the rest of the app sees the shapes it declares — otherwise `status === 1`
// (sale locked) and the status badge break, and `{buyers}` renders "w1w2…" instead
// of a count. Number() is safe for this template's value ranges; a very large master
// balance rounds but never crashes.
function num(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}
const STATUS_CODE: Record<string, CampaignStatus> = { open: 0, locked: 1 };
function statusCode(v: unknown): CampaignStatus {
  if (v === 0 || v === 1) return v;
  if (typeof v === "string") {
    const s = v.toLowerCase();
    if (s in STATUS_CODE) return STATUS_CODE[s];
    const n = Number(v);
    if (n === 0 || n === 1) return n as CampaignStatus;
  }
  return 0;
}
const NIGHT_MODE_CODE: Record<string, NightMode> = { locked: 0, released: 1 };
function nightModeCode(v: unknown): NightMode {
  if (v === 0 || v === 1) return v;
  if (typeof v === "string") {
    const s = v.toLowerCase();
    if (s in NIGHT_MODE_CODE) return NIGHT_MODE_CODE[s];
    const n = Number(v);
    if (n === 0 || n === 1) return n as NightMode;
  }
  return 0;
}
/** exchange/cancel `buyers`: the harness sends an id array; the UI wants a count. */
function count(v: unknown): number {
  return Array.isArray(v) ? v.length : num(v);
}
/** timestamps: harness sends ISO strings or ms numbers — normalize to ms. */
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
  const decimals = c ? num(c.decimals ?? 8) : 8;
  const scale = 10 ** decimals;
  const campaign: Campaign | null = c
    ? {
        price: num(c.price),
        decimals,
        targetTokens: num(c.targetTokens) / scale,
        threshold90: num(c.threshold90) / scale,
        tokensSold: num(c.tokensSold) / scale,
        nightReceived: num(c.nightReceived),
        status: statusCode(c.status),
        exchangeCount: num(c.exchangeCount),
        cancelCount: num(c.cancelCount),
        nightMode: nightModeCode(c.nightMode),
        tokenName: optName(c.tokenName),
        tokenSymbol: optName(c.tokenSymbol),
        vaultValue: num(c.vaultValue),
      }
    : null;
  const wallets: Wallet[] = Array.isArray(raw?.wallets)
    ? raw.wallets.map((w: any) => ({
        id: String(w.id),
        label: String(w.label ?? w.id),
        role: w.role,
        shieldedAddress: String(w.shieldedAddress ?? ""),
        night: num(w.night),
        tokens: num(w.tokens),
        ...(w.hasDust !== undefined ? { hasDust: !!w.hasDust } : {}),
      }))
    : [];
  const offers: Offer[] = Array.isArray(raw?.offers)
    ? raw.offers.map((o: any) => ({
        id: String(o.id),
        walletId: String(o.walletId),
        tokens: num(o.tokens),
        night: num(o.night),
        kind: o.kind,
        status: o.status,
      }))
    : [];
  const exchanges: Exchange[] = Array.isArray(raw?.exchanges)
    ? raw.exchanges.map((e: any) => ({
        id: String(e.id),
        buyers: count(e.buyers),
        totalToken: num(e.totalToken),
        totalNight: num(e.totalNight),
        blockHash: String(e.blockHash ?? ""),
        at: ms(e.at),
      }))
    : [];
  const cancels: Cancel[] = Array.isArray(raw?.cancels)
    ? raw.cancels.map((c2: any) => ({
        id: String(c2.id),
        buyers: count(c2.buyers),
        totalToken: num(c2.totalToken),
        totalNight: num(c2.totalNight),
        blockHash: String(c2.blockHash ?? ""),
        at: ms(c2.at),
      }))
    : [];
  const withdrawals: Withdrawal[] = Array.isArray(raw?.withdrawals)
    ? raw.withdrawals.map((w2: any) => ({
        id: String(w2.id),
        totalNight: num(w2.totalNight),
        blockHash: String(w2.blockHash ?? ""),
        at: ms(w2.at),
      }))
    : [];
  return {
    contractAddress: raw?.contractAddress ?? null,
    campaign,
    wallets,
    offers,
    exchanges,
    cancels,
    withdrawals,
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
    // Mutations (deploy / wallets-batch / fund / exchange / cancel / withdraw) run real
    // ZK proving and on-chain submission server-side and can take from tens of seconds to
    // minutes for large batches. The default 15s read timeout would abort a *successful*
    // op and surface a spurious "signal timed out" error. Use a long ceiling so the client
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

  /** POST /api/deploy — deploy the presale contract. */
  deploy(body: DeployBody): Promise<DeployResult> {
    return post<DeployResult>("/deploy", body);
  },

  /** POST /api/wallets/batch — create + fund N buyer wallets with random intended TOKENX counts. */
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

  /** POST /api/offers/build — build NIGHT→TOKENX offers for the given (or all) buyers. */
  buildOffers(body: OffersBuildBody = {}): Promise<OffersBuildResult> {
    return post<OffersBuildResult>("/offers/build", body);
  },

  /** POST /api/exchange — the intermediary executes pending NIGHT→TOKENX offers in ≤16-buyer batches. */
  async exchange(walletIds?: string[]): Promise<ExchangeResult> {
    const body: ExchangeBody = walletIds ? { walletIds } : {};
    const raw = await post<any>("/exchange", body);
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

  /** POST /api/cancel — holders return TOKENX → NIGHT refund (sale must still be open). */
  async cancel(walletIds?: string[]): Promise<CancelResult> {
    const body: CancelBody = walletIds ? { walletIds } : {};
    const raw = await post<any>("/cancel", body);
    return {
      batches: (Array.isArray(raw?.batches) ? raw.batches : []).map((b: any) => ({
        buyers: count(b.buyers),
        totalToken: num(b.totalToken),
        totalNight: num(b.totalNight),
        blockHash: String(b.blockHash ?? ""),
      })),
    };
  },

  /** POST /api/withdraw — owner drains the vault (released mode, sale locked). */
  async withdraw(): Promise<WithdrawResult> {
    const raw = await post<any>("/withdraw", {});
    const r = raw?.result ?? raw;
    return {
      result: {
        totalNight: num(r?.totalNight),
        blockHash: String(r?.blockHash ?? ""),
      },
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
