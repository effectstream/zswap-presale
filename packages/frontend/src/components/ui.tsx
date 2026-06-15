import type { ReactNode } from "react";
import type { Campaign, CampaignStatus } from "../types";

/** The actor a piece of UI belongs to. Drives the color accents across the app. */
export type Actor = "operator" | "buyer" | "funder" | "contract";

const ACTOR_LABEL: Record<Actor, string> = {
  operator: "Operator",
  buyer: "Buyer",
  funder: "Funder",
  contract: "Contract",
};

/** A small colored chip naming the actor that drives a tab/section. */
export function ActorChip({ actor, title }: { actor: Actor; title?: string }) {
  return (
    <span className={`actor-chip actor-chip--${actor}`} title={title} data-actor={actor}>
      {ACTOR_LABEL[actor]}
    </span>
  );
}

/**
 * Resolve the human-readable token name for the campaign, with a graceful fallback
 * while the harness doesn't yet return it. `singular` is accepted for call-site
 * symmetry; the issued token name is the same either way (defaults to "TOKENX").
 */
export function campaignNames(
  campaign: Campaign | null | undefined,
  _singular = false,
): { token: string } {
  const token = campaign?.tokenName?.trim() || "TOKENX";
  return { token };
}

/** Live connection status dot + label (shared by the topbar and the chain column). */
export function ConnIndicator({
  connected,
  loading,
  lastUpdated,
}: {
  connected: boolean;
  loading: boolean;
  lastUpdated: number | null;
}) {
  const cls = connected ? "dot--ok" : loading ? "dot--pending" : "dot--err";
  const label = connected ? "Connected" : loading ? "Connecting…" : "Disconnected";
  return (
    <span className="conn">
      <span className={`dot ${cls}`} />
      {label}
      {connected && lastUpdated ? (
        <span className="conn__time">· {new Date(lastUpdated).toLocaleTimeString()}</span>
      ) : null}
    </span>
  );
}

/** Compact legend mapping each color accent to its actor. */
export function ActorLegend() {
  const items: Actor[] = ["operator", "buyer", "funder", "contract"];
  return (
    <div className="legend" aria-label="Actor color legend">
      {items.map((a) => (
        <span key={a} className="legend__item">
          <span className={`legend__swatch legend__swatch--${a}`} />
          {ACTOR_LABEL[a]}
        </span>
      ))}
    </div>
  );
}

/** A titled dashboard card. */
export function Card({
  title,
  subtitle,
  right,
  children,
  accent,
}: {
  title: string;
  subtitle?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  /** Optional actor accent for the card header (a left bar in that actor's color). */
  accent?: Actor;
}) {
  return (
    <section className={`card ${accent ? `card--accent card--accent-${accent}` : ""}`}>
      <header className="card__head">
        <div>
          <h2 className="card__title">{title}</h2>
          {subtitle ? <p className="card__subtitle">{subtitle}</p> : null}
        </div>
        {right ? <div className="card__right">{right}</div> : null}
      </header>
      <div className="card__body">{children}</div>
    </section>
  );
}

/** A horizontal progress bar with a label and an optional threshold marker. */
export function ProgressBar({
  value,
  max,
  label,
  tone = "accent",
  marker,
  markerLabel,
}: {
  value: number;
  max: number;
  label?: ReactNode;
  tone?: "accent" | "good";
  /** Optional value at which to draw a vertical threshold line (e.g. the 90% mark). */
  marker?: number;
  markerLabel?: string;
}) {
  const safeMax = max > 0 ? max : 0;
  const pct = safeMax > 0 ? Math.min(100, Math.round((value / safeMax) * 100)) : 0;
  const markerPct =
    marker !== undefined && safeMax > 0 ? Math.min(100, Math.max(0, (marker / safeMax) * 100)) : null;
  return (
    <div className="progress">
      {label ? <div className="progress__label">{label}</div> : null}
      <div className="progress__track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={`progress__fill progress__fill--${tone}`} style={{ width: `${pct}%` }} />
        {markerPct !== null ? (
          <span className="progress__marker" style={{ left: `${markerPct}%` }} title={markerLabel} aria-hidden />
        ) : null}
      </div>
      <div className="progress__pct">{pct}%</div>
    </div>
  );
}

const STATUS_LABEL: Record<CampaignStatus, string> = {
  0: "Open",
  1: "Locked",
};
const STATUS_TONE: Record<CampaignStatus, string> = {
  0: "badge--open",
  1: "badge--complete",
};

export function StatusBadge({ status }: { status: CampaignStatus }) {
  return <span className={`badge ${STATUS_TONE[status] ?? ""}`}>{STATUS_LABEL[status] ?? `#${status}`}</span>;
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="stat">
      <div className="stat__value">{value}</div>
      <div className="stat__label">{label}</div>
      {sub ? <div className="stat__sub">{sub}</div> : null}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

/** Inline status line for an in-progress / errored action. */
export function ActionStatus({
  pending,
  error,
  ok,
}: {
  pending?: boolean;
  error?: string | null;
  ok?: ReactNode;
}) {
  if (pending) return <span className="action-status action-status--pending">Working…</span>;
  if (error) return <span className="action-status action-status--error">{error}</span>;
  if (ok) return <span className="action-status action-status--ok">{ok}</span>;
  return null;
}

/** Truncate a long hex string for compact display, keeping head + tail. */
export function shortHash(s: string | null | undefined, head = 8, tail = 6): string {
  if (!s) return "—";
  if (s.length <= head + tail + 1) return s;
  return `${s.slice(0, head)}…${s.slice(-tail)}`;
}

/** Monospace, click-to-select address/hash cell. */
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
