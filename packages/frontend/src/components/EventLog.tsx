import { useEffect, useRef, useState } from "react";
import { subscribeEvents } from "../api";
import type { ProgressEvent } from "../types";

interface LogLine {
  seq: number;
  at: number;
  type: string;
  msg: string;
}

const MAX_LINES = 200;

/**
 * Live log fed by the harness SSE stream (GET /api/events), rendered as a fixed-height
 * console pinned to the bottom of the page (full width, below the two-pane shell).
 * Optional — purely informational. Reconnects implicitly via EventSource; failures are
 * silent (the badge just shows "off").
 */
export function EventLog() {
  const [lines, setLines] = useState<LogLine[]>([]);
  const [live, setLive] = useState(false);
  const seq = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsubscribe = subscribeEvents(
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
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [lines]);

  return (
    <section className="logbar" aria-label="Live events from the harness">
      <div className="logbar__head">
        <span className="logbar__title">Live events</span>
        <span className={`pill ${live ? "pill--good" : "pill--muted"}`}>{live ? "streaming" : "off"}</span>
        <span className="logbar__hint">server-sent progress · GET /api/events</span>
      </div>
      <div className="logbar__body">
        {lines.length === 0 ? (
          <p className="logbar__empty">No events yet. Run an action (deploy, exchange, cancel) to see live progress.</p>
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
    </section>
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
