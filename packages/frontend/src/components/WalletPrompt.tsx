// The wallet-style approval modal. Renders the single pending request from walletPrompt
// (connect or a signature) as a centered popup with Approve/Reject — making the built-in
// seed wallet feel like a real extension wallet. Mounted once at the app root.

import { useState, useSyncExternalStore } from "react";
import { subscribe, getCurrent, resolveCurrent } from "../client/walletPrompt";
import { Icon } from "./icons";

/** A small, optional "import an existing recovery phrase" suggestion inside the Connect popup —
    shown only to a fresh user (no wallet stored yet). `onImport` connects the imported wallet; on
    success we resolve the connect request as approved so the connect flow finishes on that wallet. */
function ConnectImport({ onImport }: { onImport: (phrase: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async () => {
    setErr(null);
    setBusy(true);
    try {
      await onImport(phrase);
      resolveCurrent(true); // imported wallet is now connected → let the connect flow finish on it
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false); // stay open so the user can correct the phrase
    }
  };

  if (!open) {
    return (
      <button type="button" className="wprompt__import-link" onClick={() => setOpen(true)}>
        Import an existing recovery phrase
      </button>
    );
  }
  return (
    <div className="wprompt__import">
      <textarea
        className="wprompt__import-input"
        rows={3}
        placeholder="Paste your 12 or 24-word recovery phrase…"
        value={phrase}
        spellCheck={false}
        autoFocus
        disabled={busy}
        onChange={(e) => setPhrase(e.target.value)}
      />
      {err ? <div className="wprompt__import-err">{err}</div> : null}
      <div className="wprompt__import-actions">
        <button
          type="button"
          className="wprompt__import-cancel"
          disabled={busy}
          onClick={() => { setOpen(false); setPhrase(""); setErr(null); }}
        >
          Cancel
        </button>
        <button type="button" className="zs-btn zs-btn--primary" disabled={busy || !phrase.trim()} onClick={submit}>
          {busy ? "Importing…" : "Import wallet"}
        </button>
      </div>
    </div>
  );
}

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
        {req.kind === "connect" && req.allowImport && req.onImport ? (
          <ConnectImport onImport={req.onImport} />
        ) : null}
      </div>
    </div>
  );
}
