// The wallet-style approval modal. Renders the single pending request from walletPrompt
// (connect or a signature) as a centered popup with Approve/Reject — making the built-in
// seed wallet feel like a real extension wallet. Mounted once at the app root.

import { useSyncExternalStore } from "react";
import { subscribe, getCurrent, resolveCurrent } from "../client/walletPrompt";
import { Icon } from "./icons";

export function WalletPrompt() {
  const req = useSyncExternalStore(subscribe, getCurrent, getCurrent);
  if (!req) return null;
  return (
    <div className="wprompt__scrim" role="dialog" aria-modal="true" onClick={() => resolveCurrent(false)}>
      <div className="wprompt" onClick={(e) => e.stopPropagation()}>
        <div className="wprompt__brand">
          <span className="wprompt__logo">
            <Icon.shield />
          </span>
          <span className="wprompt__name">ZSwap Wallet</span>
          <span className="wallet__dot" style={{ marginLeft: "auto" }} />
        </div>
        <div className="wprompt__title">{req.title}</div>
        {req.subtitle ? <div className="wprompt__sub">{req.subtitle}</div> : null}
        {req.rows.length ? (
          <div className="wprompt__rows">
            {req.rows.map((r, i) => (
              <div key={i} className="wprompt__row">
                <span className="wprompt__row-k">{r.label}</span>
                <span className="wprompt__row-v">{r.value}</span>
              </div>
            ))}
          </div>
        ) : null}
        <div className="wprompt__actions">
          <button type="button" className="zs-btn zs-btn--ghost" onClick={() => resolveCurrent(false)}>
            Reject
          </button>
          <button type="button" className="zs-btn zs-btn--primary" onClick={() => resolveCurrent(true)}>
            {req.approveLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
