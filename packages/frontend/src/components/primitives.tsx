// Shared presentational primitives, ported/adapted from the ZSwap design system.
// Coin · Progress · StatusBadge · Advanced disclosure · Modal · ConnIndicator · ActionStatus
// plus small formatting helpers.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Campaign, CampaignStatus } from "../types";
import { Icon } from "./icons";

// ── token display metadata, derived from the real campaign ───────────────────
// The contract stores both a token NAME and a SYMBOL on-chain. The reference's rich
// token cards also want a tint + glyph, which we derive deterministically from the
// name so the coin looks stable across renders. For older contracts that have no
// on-chain symbol we fall back to a slug of the name.
const TINTS = ["#5B2BE0", "#0E9F8B", "#C2410C", "#B0257E", "#1D4ED8", "#9333EA", "#0891B2", "#DC2626"];

export interface TokenMeta {
  name: string;
  ticker: string;
  tint: string;
  glyph: string;
}

export function tokenMeta(campaign: Campaign | null | undefined): TokenMeta {
  const named = campaign?.tokenName?.trim();
  const sym = campaign?.tokenSymbol?.trim();
  const name = named || "Token";
  // Prefer the on-chain SYMBOL; otherwise derive a ticker from the name (older contracts
  // had no symbol), and with no name at all show "TOKEN".
  const ticker = sym
    ? sym.toUpperCase()
    : named
      ? (named.replace(/[^A-Za-z0-9]/g, "").slice(0, 4) || "TKN").toUpperCase()
      : "TOKEN";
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
  marker,
  markerLabel,
  unit = "tokens",
  pending = 0,
}: {
  value: number;
  max: number;
  marker?: number;
  markerLabel?: string;
  unit?: string;
  /** Committed-but-not-yet-settled amount, drawn as an animated striped segment ON TOP of the
      settled fill — shows what WILL happen once it settles, distinct from what's already on-chain. */
  pending?: number;
}) {
  const safeMax = max > 0 ? max : 0;
  const pct = safeMax > 0 ? Math.min(100, Math.round((value / safeMax) * 100)) : 0;
  // The pending segment starts where the settled fill ends and is capped to the remaining track.
  const pendingPct = safeMax > 0 && pending > 0 ? Math.min(100 - pct, (pending / safeMax) * 100) : 0;
  const markerPct = marker !== undefined && safeMax > 0 ? Math.min(100, Math.max(0, (marker / safeMax) * 100)) : null;
  const full = pct >= 100;
  return (
    <div>
      <div className="prog__track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={`prog__fill${full ? " prog__fill--full" : ""}`} style={{ width: `${pct}%` }} />
        {pendingPct > 0 ? (
          <div
            className="prog__fill prog__fill--pending"
            style={{ left: `${pct}%`, width: `${pendingPct}%` }}
            title={`${fmt(pending)} ${unit} committed — settling`}
          />
        ) : null}
        {markerPct !== null ? <span className="prog__marker" style={{ left: `${markerPct}%` }} title={markerLabel} aria-hidden /> : null}
      </div>
      <div className="prog__legend">
        <span className="zs-num">
          {fmt(value)}
          {pending > 0 ? <span className="prog__pending-amt"> + {fmt(pending)} settling</span> : null} / {fmt(safeMax)} {unit}
        </span>
        <span className="zs-num prog__pct" style={{ color: full ? "var(--pos)" : "var(--accent)" }}>{pct}%</span>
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

// ── modal / popup ─────────────────────────────────────────────────────────────
// A lightweight, dependency-free dialog: portalled to <body>, dismisses on Escape or a
// backdrop click, and locks body scroll while open. Used for the contextual "Sale
// settings" details, which overlay the page on demand instead of expanding the card.
export function Modal({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    // Close on backdrop mousedown (not click) so a drag that starts inside the panel and
    // releases on the backdrop doesn't dismiss it; stopPropagation keeps panel clicks in.
    <div className="modal" role="presentation" onMouseDown={onClose}>
      <div
        className="modal__panel"
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal__head">
          <span className="modal__title">{title}</span>
          <button type="button" className="modal__close" onClick={onClose} aria-label="Close">
            <Icon.close />
          </button>
        </div>
        <div className="modal__body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

// ── hover tooltip ─────────────────────────────────────────────────────────────
// A visible tooltip (native `title` only shows the help cursor and is easy to miss).
// The bubble is portalled to <body> and fixed-positioned from the trigger's rect, so it
// is never clipped by a scroll container (e.g. the Sale settings modal). Hover or focus
// shows it; the trigger carries a dotted underline as the affordance.
export function Tip({ text, children }: { text: string; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ x: r.left + r.width / 2, y: r.top });
  };
  const hide = () => setPos(null);
  return (
    <span
      ref={ref}
      className="tip"
      tabIndex={0}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      aria-label={text}
    >
      {children}
      {pos
        ? createPortal(
            <span className="tip__pop" role="tooltip" style={{ left: pos.x, top: pos.y }}>
              {text}
            </span>,
            document.body,
          )
        : null}
    </span>
  );
}

// ── connection indicator ──────────────────────────────────────────────────────
// When connected the label is the network name rather than a bare "Connected", sourced
// from the build-time VITE_NETWORK env (override via shell or .env.local; falls back to
// the local dev network).
const NETWORK = import.meta.env.VITE_NETWORK || "Undeployed";
export function ConnIndicator({ connected, loading }: { connected: boolean; loading: boolean }) {
  const cls = connected ? "conn__dot--ok" : loading ? "conn__dot--pending" : "conn__dot--err";
  const label = connected ? NETWORK : loading ? "Connecting…" : "Disconnected";
  return (
    <span className="conn">
      <span className={`conn__dot ${cls}`} />
      {label}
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

/**
 * Click-to-copy inline text. Shows the FULL value by default (set `short` to truncate),
 * copies it to the clipboard on click, and flashes "Copied". The full value is always what
 * gets copied. Mirrors the diag-row copy affordance.
 */
export function CopyText({
  value,
  short,
  head = 8,
  tail = 6,
  className,
}: {
  value: string;
  short?: boolean;
  head?: number;
  tail?: number;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard unavailable (insecure context) — no-op */
    }
  };
  return (
    <button
      type="button"
      className={`copytext${className ? ` ${className}` : ""}`}
      onClick={() => void copy()}
      title={copied ? "Copied!" : `${value} — click to copy`}
    >
      <Mono>{short ? shortHash(value, head, tail) : value}</Mono>
      {copied ? <span className="copytext__done">Copied</span> : <Icon.copy className="copytext__icon" />}
    </button>
  );
}

// ── formatting helpers ────────────────────────────────────────────────────────
export function fmt(n: number, digits = 0): string {
  if (!Number.isFinite(n)) return "0";
  return n.toLocaleString(undefined, { maximumFractionDigits: digits });
}

/**
 * Convert a RAW on-chain amount (base units) to a human FULL-token value and format it.
 * On-chain token amounts are integers in base units where 1 full token = 10^decimals base
 * units; a holding of "100 GATE" is stored as 10,000,000,000 when decimals = 8. This is the
 * single source of truth for that conversion — use it (or <TokenAmount>) EVERYWHERE a raw
 * balance is shown so base units never leak into the UI. `decimals <= 0` means the amount is
 * already whole units (e.g. NIGHT/USDMx in this app), so it passes through unchanged.
 */
export function formatUnits(raw: bigint | number, decimals = 0, digits = 0): string {
  if (decimals <= 0) return fmt(typeof raw === "bigint" ? Number(raw) : raw, digits);
  if (typeof raw === "bigint") {
    const base = 10n ** BigInt(decimals);
    // Split whole/fractional in bigint space so large balances don't lose precision.
    return fmt(Number(raw / base) + Number(raw % base) / Number(base), digits);
  }
  return fmt(raw / 10 ** decimals, digits);
}

/**
 * Render a raw base-unit token amount as full tokens (via formatUnits), optionally with a
 * symbol. The canonical way to display any on-chain token value.
 */
export function TokenAmount({
  value,
  decimals = 0,
  symbol,
  digits = 0,
  className,
  style,
}: {
  value: bigint | number;
  decimals?: number;
  symbol?: string;
  digits?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span className={`zs-num${className ? ` ${className}` : ""}`} style={style}>
      {formatUnits(value, decimals, digits)}
      {symbol ? ` ${symbol}` : ""}
    </span>
  );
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
