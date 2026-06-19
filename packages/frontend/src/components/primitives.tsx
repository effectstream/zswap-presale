// Shared presentational primitives, ported/adapted from the ZSwap design system.
// Coin · Progress · StatusBadge · Advanced disclosure · ConnIndicator · ActionStatus
// plus small formatting helpers.

import { useState, type ReactNode } from "react";
import type { Campaign, CampaignStatus } from "../types";
import { Icon } from "./icons";

// ── token display metadata, derived from the real campaign ───────────────────
// Our contract only stores a token NAME; the reference's rich token cards want a
// ticker, tint and glyph too. Derive them deterministically from the name so the
// coin looks stable across renders.
const TINTS = ["#5B2BE0", "#0E9F8B", "#C2410C", "#B0257E", "#1D4ED8", "#9333EA", "#0891B2", "#DC2626"];

export interface TokenMeta {
  name: string;
  ticker: string;
  tint: string;
  glyph: string;
}

export function tokenMeta(campaign: Campaign | null | undefined): TokenMeta {
  const name = campaign?.tokenName?.trim() || "TOKENX";
  const ticker = (name.replace(/[^A-Za-z0-9]/g, "").slice(0, 4) || "TKN").toUpperCase();
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return { name, ticker, tint: TINTS[h % TINTS.length], glyph: name[0]?.toUpperCase() ?? "T" };
}

export function Coin({ meta, size }: { meta: TokenMeta; size?: "lg" | "sm" }) {
  const cls = "zs-coin zs-coin--shielded" + (size === "lg" ? " zs-coin--lg" : size === "sm" ? " zs-coin--sm" : "");
  return (
    <span className={cls} style={{ background: meta.tint }} title="Shielded token">
      {meta.glyph}
    </span>
  );
}

// ── progress bar ─────────────────────────────────────────────────────────────
export function Progress({
  value,
  max,
  committed = 0,
  marker,
  markerLabel,
  unit = "tokens",
}: {
  value: number;
  max: number;
  /** Committed-but-not-yet-settled amount (pending offers awaiting the 90% batch). Drawn as
   *  a lighter segment stacked after the solid sold fill, so committing visibly moves the bar. */
  committed?: number;
  marker?: number;
  markerLabel?: string;
  unit?: string;
}) {
  const safeMax = max > 0 ? max : 0;
  const soldPct = safeMax > 0 ? Math.min(100, (value / safeMax) * 100) : 0;
  const committedPct = safeMax > 0 ? Math.max(0, Math.min(100 - soldPct, (committed / safeMax) * 100)) : 0;
  const totalPct = Math.round(soldPct + committedPct);
  const markerPct = marker !== undefined && safeMax > 0 ? Math.min(100, Math.max(0, (marker / safeMax) * 100)) : null;
  const full = soldPct >= 100;
  return (
    <div>
      <div className="prog__track" role="progressbar" aria-valuenow={totalPct} aria-valuemin={0} aria-valuemax={100}>
        <div className={`prog__fill${full ? " prog__fill--full" : ""}`} style={{ width: `${soldPct}%` }} />
        {committedPct > 0 ? (
          <div className="prog__fill--committed" style={{ left: `${soldPct}%`, width: `${committedPct}%` }} title={`${fmt(committed)} ${unit} committed (settles at 90%)`} />
        ) : null}
        {markerPct !== null ? <span className="prog__marker" style={{ left: `${markerPct}%` }} title={markerLabel} aria-hidden /> : null}
      </div>
      <div className="prog__legend">
        <span className="zs-num">
          {committed > 0
            ? `${fmt(value)} sold · ${fmt(committed)} committed / ${fmt(safeMax)} ${unit}`
            : `${fmt(value)} / ${fmt(safeMax)} ${unit}`}
        </span>
        <span className="zs-num prog__pct" style={{ color: full ? "var(--pos)" : "var(--accent)" }}>{totalPct}%</span>
      </div>
    </div>
  );
}

// ── status badge — text is strictly "Open"/"Locked" (e2e relies on `.badge`) ──
const STATUS_LABEL: Record<CampaignStatus, string> = { 0: "Open", 1: "Locked" };
const STATUS_TONE: Record<CampaignStatus, string> = { 0: "badge--open", 1: "badge--complete" };

export function StatusBadge({ status }: { status: CampaignStatus }) {
  return (
    <span className={`badge ${STATUS_TONE[status] ?? ""}`}>
      <Icon.dot /> {STATUS_LABEL[status] ?? `#${status}`}
    </span>
  );
}

// ── contextual "Advanced" disclosure — subtle, closed by default ──────────────
export function Advanced({
  label = "Advanced",
  hint,
  defaultOpen = false,
  children,
}: {
  label?: string;
  hint?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="adv">
      <button type="button" className="adv__summary" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon.chevR className="adv__chev" />
        {label}
        {hint ? <span className="adv__hint">{hint}</span> : null}
      </button>
      {open ? <div className="adv__body">{children}</div> : null}
    </div>
  );
}

// ── connection indicator ──────────────────────────────────────────────────────
export function ConnIndicator({ connected, loading, lastUpdated }: { connected: boolean; loading: boolean; lastUpdated: number | null }) {
  const cls = connected ? "conn__dot--ok" : loading ? "conn__dot--pending" : "conn__dot--err";
  const label = connected ? "Connected" : loading ? "Connecting…" : "Disconnected";
  return (
    <span className="conn">
      <span className={`conn__dot ${cls}`} />
      {label}
      {connected && lastUpdated ? <span className="conn__time">· {new Date(lastUpdated).toLocaleTimeString()}</span> : null}
    </span>
  );
}

// ── inline action status ──────────────────────────────────────────────────────
export function ActionStatus({ pending, error, ok }: { pending?: boolean; error?: string | null; ok?: ReactNode }) {
  if (pending) return <span className="action-status action-status--pending">Working…</span>;
  if (error) return <span className="action-status action-status--error">{error}</span>;
  if (ok) return <span className="action-status action-status--ok">{ok}</span>;
  return null;
}

// ── formatting helpers ────────────────────────────────────────────────────────
export function fmt(n: number, digits = 0): string {
  if (!Number.isFinite(n)) return "0";
  return n.toLocaleString(undefined, { maximumFractionDigits: digits });
}

export function shortHash(s: string | null | undefined, head = 8, tail = 6): string {
  if (!s) return "—";
  if (s.length <= head + tail + 1) return s;
  return `${s.slice(0, head)}…${s.slice(-tail)}`;
}

export function Mono({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <code className="mono" title={title}>
      {children}
    </code>
  );
}

export function fmtTime(at: number | undefined): string {
  if (!at) return "—";
  try {
    return new Date(at).toLocaleTimeString();
  } catch {
    return String(at);
  }
}
