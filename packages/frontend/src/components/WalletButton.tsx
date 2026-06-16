import { useState } from "react";
import { useWallet } from "../client/WalletContext";
import { Icon } from "./icons";
import { Mono, shortHash } from "./primitives";

/**
 * Header wallet-connect control. Disconnected → a "Connect wallet" menu (a local
 * seed wallet, prominent on undeployed; real networks note extension support is
 * coming). Connected → the address + a copy/disconnect menu. The connection is the
 * persistent browser wallet the buy flow + holdings use.
 */
export function WalletButton() {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const undeployed = w.networkId === "undeployed";

  if (w.status === "connecting") {
    return (
      <button type="button" className="zs-btn zs-btn--ghost" disabled>
        <Icon.shield /> Connecting…
      </button>
    );
  }

  if (w.status === "connected" && w.address) {
    return (
      <div className="wallet">
        <button type="button" className="zs-btn zs-btn--ghost wallet__pill" onClick={() => setOpen((o) => !o)} title={w.address}>
          <span className="wallet__dot" /> <Mono>{shortHash(w.address, 12, 6)}</Mono>
        </button>
        {open ? (
          <div className="wallet__menu" onMouseLeave={() => setOpen(false)}>
            <div className="wallet__head">Local wallet{w.networkId ? ` · ${w.networkId}` : ""}</div>
            <button
              type="button"
              className="wallet__item"
              onClick={() => {
                navigator.clipboard?.writeText(w.address ?? "").catch(() => {});
                setOpen(false);
              }}
            >
              Copy address
            </button>
            <button type="button" className="wallet__item" onClick={() => { w.disconnect(false); setOpen(false); }}>
              Disconnect
            </button>
            <button type="button" className="wallet__item wallet__item--danger" onClick={() => { w.disconnect(true); setOpen(false); }}>
              Forget wallet
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  // idle / error
  return (
    <div className="wallet">
      <button type="button" className="zs-btn zs-btn--ghost" onClick={() => setOpen((o) => !o)}>
        <Icon.shield /> Connect wallet
      </button>
      {open ? (
        <div className="wallet__menu" onMouseLeave={() => setOpen(false)}>
          <button type="button" className="wallet__item" onClick={() => { void w.connect(); setOpen(false); }}>
            {undeployed ? "Local dev wallet" : "Local wallet (seed)"}
          </button>
          {undeployed ? (
            <div className="wallet__note">Generates a seed wallet, auto-funded by the operator faucet on buy.</div>
          ) : (
            <div className="wallet__note">Fund it from the Faucet tab. Browser-extension wallets coming soon.</div>
          )}
          {w.error ? <div className="wallet__err">{w.error}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
