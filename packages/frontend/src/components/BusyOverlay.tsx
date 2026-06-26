import { createPortal } from "react-dom";
import { useBusyCount } from "../client/busyStore";

/**
 * Full-page blocking overlay shown while ANY wallet action is in flight (commit/buy, faucet mint,
 * deploy, withdraw, cancel — reported via useReportBusy). Wallet ops do client-side proving that
 * can take a while and MUST NOT overlap, so we capture all pointer/scroll input behind a spinner
 * until the action resolves. Portalled to <body> so it covers the whole viewport.
 */
export function BusyOverlay() {
  const busy = useBusyCount();
  if (busy <= 0) return null;
  return createPortal(
    <div className="busy" role="alert" aria-busy="true" aria-live="assertive">
      <div className="busy__box">
        <span className="busy__spinner" aria-hidden />
        <span className="busy__label">Working…</span>
        <span className="busy__hint">Approving in your wallet — keep this tab open.</span>
      </div>
    </div>,
    document.body,
  );
}
