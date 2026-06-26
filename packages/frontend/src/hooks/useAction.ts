import { useCallback, useState } from "react";
import { ApiError } from "../api";
import { useReportBusy } from "../client/busyStore";

export interface UseAction<TArgs extends unknown[], TResult> {
  run: (...args: TArgs) => Promise<TResult | undefined>;
  pending: boolean;
  error: string | null;
  result: TResult | null;
  reset: () => void;
}

/**
 * Wraps an async API call with pending/error/result state and (optionally) triggers a
 * state refresh on success. Errors are caught and surfaced as strings so a failing
 * harness never throws into the render tree.
 */
export function useAction<TArgs extends unknown[], TResult>(
  fn: (...args: TArgs) => Promise<TResult>,
  onSuccess?: (result: TResult) => void,
): UseAction<TArgs, TResult> {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TResult | null>(null);

  const run = useCallback(
    async (...args: TArgs) => {
      setPending(true);
      setError(null);
      try {
        const res = await fn(...args);
        setResult(res);
        onSuccess?.(res);
        return res;
      } catch (err) {
        setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
        return undefined;
      } finally {
        setPending(false);
      }
    },
    // fn/onSuccess are recreated per-render by callers; we intentionally re-bind each render.
    [fn, onSuccess],
  );

  const reset = useCallback(() => {
    setError(null);
    setResult(null);
  }, []);

  // Block the page (via <BusyOverlay>) while this action is in flight.
  useReportBusy(pending);

  return { run, pending, error, result, reset };
}
