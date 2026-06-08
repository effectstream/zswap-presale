/**
 * events.ts — a tiny in-process pub/sub used to fan progress messages out to
 * SSE subscribers (GET /api/events) and the server log.
 */

export interface ProgressEvent {
  type: string; // e.g. "fund", "offer", "settle", "redeem", "deploy", "error", "done"
  msg: string;
  // deno-lint-ignore no-explicit-any
  [k: string]: any;
}

type Listener = (e: ProgressEvent) => void;

class EventBus {
  #listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  emit(e: ProgressEvent): void {
    // mirror to server stdout for debugging
    const extra = Object.keys(e)
      .filter((k) => k !== "type" && k !== "msg")
      .map((k) => `${k}=${typeof e[k] === "bigint" ? e[k].toString() : JSON.stringify(e[k])}`)
      .join(" ");
    console.log(`[${e.type}] ${e.msg}${extra ? "  " + extra : ""}`);
    for (const fn of this.#listeners) {
      try {
        fn(e);
      } catch {
        /* ignore listener errors */
      }
    }
  }
}

export const bus = new EventBus();

export function emit(type: string, msg: string, extra: Record<string, unknown> = {}): void {
  bus.emit({ type, msg, ...extra });
}
