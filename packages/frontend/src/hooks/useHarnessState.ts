import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../api";
import { usePresaleClient } from "../client/context";
import type { HarnessState } from "../types";

export interface UseHarnessState {
  /** Latest successful snapshot, or null until the first one arrives. */
  state: HarnessState | null;
  /** True while the harness is reachable and returning state. */
  connected: boolean;
  /** Last error message when disconnected (null when connected). */
  error: string | null;
  /** True before the very first response (success or failure). */
  loading: boolean;
  /** Unix-ms timestamp of the last successful fetch. */
  lastUpdated: number | null;
  /** Force an immediate refetch (e.g. right after an action). */
  refresh: () => void;
}

/**
 * Polls GET /api/state on an interval to keep the dashboard live. Stays mounted and
 * keeps retrying when the harness is down — surfacing `connected:false` so the UI can
 * show a "harness not connected" banner without crashing.
 */
export function useHarnessState(intervalMs = 3000): UseHarnessState {
  const client = usePresaleClient();
  const [state, setState] = useState<HarnessState | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);

  // Bumping this triggers an immediate refetch via the effect dependency.
  const [nonce, setNonce] = useState(0);
  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  // Guard against overlapping requests (a slow fetch + a tick or a manual refresh).
  const inFlight = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    const tick = async () => {
      if (inFlight.current) return;
      inFlight.current = true;
      try {
        const next = await client.getState(controller.signal);
        if (cancelled) return;
        setState(next);
        setConnected(true);
        setError(null);
        setLastUpdated(Date.now());
      } catch (err) {
        if (cancelled) return;
        setConnected(false);
        setError(
          err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err),
        );
      } finally {
        inFlight.current = false;
        if (!cancelled) setLoading(false);
      }
    };

    void tick();
    const handle = setInterval(() => void tick(), intervalMs);

    return () => {
      cancelled = true;
      controller.abort();
      clearInterval(handle);
    };
  }, [intervalMs, nonce, client]);

  return { state, connected, error, loading, lastUpdated, refresh };
}
