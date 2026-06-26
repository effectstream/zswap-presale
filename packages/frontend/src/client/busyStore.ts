// Global "a wallet action is in flight" signal. Wallet operations (commit/buy, faucet mint,
// deploy, withdraw, cancel) are long (client-side proving) and must NOT overlap — a second
// action mid-prove corrupts wallet/offer state. Components report their busy state here; a
// single <BusyOverlay> blocks the page while count > 0.
//
// A plain module-level counter (not React state) so any component can contribute without a
// shared provider; subscribers are notified on every change.

import { useEffect, useState } from "react";

let count = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

/** Adjust the in-flight wallet-action count (+1 when an action starts, -1 when it ends). */
export function reportBusyDelta(delta: number): void {
  count = Math.max(0, count + delta);
  emit();
}

/** Subscribe a component to the global busy count (re-renders on change). */
export function useBusyCount(): number {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((x) => x + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return count;
}

/**
 * Report this component's `active` flag into the global busy count for as long as it's true.
 * Call it with an action's pending/busy boolean; the overlay shows while ANY reporter is active.
 */
export function useReportBusy(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    reportBusyDelta(1);
    return () => reportBusyDelta(-1);
  }, [active]);
}
