import { useEffect, useRef, useState } from "react";
import { usePresaleClient } from "../client/context";
import type { HarnessState, ProgressEvent } from "../types";
import { fmt, Mono, shortHash, tokenMeta } from "./primitives";

interface LogLine {
  seq: number;
  at: number;
  type: string;
  msg: string;
}
const MAX_LINES = 200;

/**
 * Toggleable right-hand drawer: the live harness event stream (SSE) + read-only
 * chain diagnostics (funder-pool DUST, buyer balances). Stays mounted so the SSE
 * connection persists across opens; just slides in/out. Hidden by default.
 */
export function LogDrawer({ open, onClose, state }: { open: boolean; onClose: () => void; state: HarnessState | null }) {
  const client = usePresaleClient();
  const [lines, setLines] = useState<LogLine[]>([]);
  const [live, setLive] = useState(false);
  const seq = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsubscribe = client.subscribeEvents(
      (e: ProgressEvent) => {
        setLive(true);
        setLines((prev) => {
          const msg = e.msg ?? summarize(e);
          const line: LogLine = { seq: seq.current++, at: Date.now(), type: e.type ?? "event", msg };
          const next = [...prev, line];
          return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
        });
      },
      () => setLive(false),
    );
    return unsubscribe;
  }, [client]);

  useEffect(() => {
    if (open) endRef.current?.scrollIntoView({ block: "end" });
  }, [lines, open]);

  return (
    <>
      <div className={`drawer-scrim${open ? " drawer-scrim--open" : ""}`} onClick={onClose} aria-hidden />
      <aside className={`drawer${open ? " drawer--open" : ""}`} aria-label="Logs and diagnostics" aria-hidden={!open}>
        <div className="drawer__head">
          <span className="drawer__title">Activity</span>
          <span className={`zs-pill ${live ? "zs-pill--good" : "zs-pill--muted"}`}>{live ? "streaming" : "idle"}</span>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="drawer__body">
          <div>
            <div className="drawer__section-title">
              <span className="zs-tag">Live events</span>
              <span className="note" style={{ marginLeft: "auto" }}>GET /api/events</span>
            </div>
            <div className="log">
              {lines.length === 0 ? (
                <p className="log__empty">No events yet. Run an action (buy, deploy, batch) to see live progress.</p>
              ) : (
                lines.map((l) => (
                  <div key={l.seq} className="log__line">
                    <span className="log__time">{new Date(l.at).toLocaleTimeString()}</span>
                    <span className="log__type">{l.type}</span>
                    <span className="log__msg">{l.msg}</span>
                  </div>
                ))
              )}
              <div ref={endRef} />
            </div>
          </div>

          <Diagnostics state={state} />
        </div>
      </aside>
    </>
  );
}

function Diagnostics({ state }: { state: HarnessState | null }) {
  const wallets = state?.wallets ?? [];
  const pool = wallets.filter((w) => w.role === "master" || w.role === "funder");
  const buyers = wallets.filter((w) => w.role === "buyer");
  const dustReady = pool.filter((w) => w.hasDust).length;
  const meta = tokenMeta(state?.campaign);
  const totalNight = buyers.reduce((s, w) => s + w.night, 0);
  const totalTokens = buyers.reduce((s, w) => s + w.tokens, 0);

  return (
    <div>
      <div className="drawer__section-title">
        <span className="zs-tag">Funder pool</span>
        <span className="zs-pill zs-pill--good" style={{ marginLeft: "auto" }}>{dustReady}/{pool.length} dust-ready</span>
      </div>
      <div className="diag">
        {pool.length === 0 ? (
          <p className="note">No funder pool yet — the harness seeds it at startup.</p>
        ) : (
          pool.map((w) => (
            <div key={w.id} className="diag__row">
              <span className="diag__label">{w.label}{w.role === "master" ? " (operator)" : ""}</span>
              <span className={`dust ${w.hasDust ? "dust--ok" : "dust--off"}`}>{w.hasDust ? "● dust" : "○ no dust"}</span>
            </div>
          ))
        )}
      </div>

      <div className="drawer__section-title" style={{ marginTop: 18 }}>
        <span className="zs-tag">Buyer balances</span>
        <span className="zs-pill" style={{ marginLeft: "auto" }}>{buyers.length} buyers</span>
      </div>
      {buyers.length === 0 ? (
        <p className="note">No buyers yet.</p>
      ) : (
        <table className="tbl">
          <thead>
            <tr>
              <th>Buyer</th>
              <th className="num">NIGHT</th>
              <th className="num">{meta.ticker}</th>
            </tr>
          </thead>
          <tbody>
            {buyers.map((w) => (
              <tr key={w.id}>
                <td><Mono title={w.shieldedAddress}>{shortHash(w.shieldedAddress, 6, 4)}</Mono></td>
                <td className="num">{fmt(w.night)}</td>
                <td className="num">{fmt(w.tokens)}</td>
              </tr>
            ))}
            <tr className="row--total">
              <td>Total ({buyers.length})</td>
              <td className="num">{fmt(totalNight)}</td>
              <td className="num">{fmt(totalTokens)}</td>
            </tr>
          </tbody>
        </table>
      )}
    </div>
  );
}

function summarize(e: ProgressEvent): string {
  const { type: _type, msg: _msg, ...rest } = e;
  const keys = Object.keys(rest);
  if (keys.length === 0) return "";
  try {
    return JSON.stringify(rest);
  } catch {
    return keys.join(", ");
  }
}
