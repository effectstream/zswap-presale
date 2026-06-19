import { useState } from "react";
import { useWallet } from "../client/WalletContext";
import { Icon } from "./icons";
import { Mono, shortHash } from "./primitives";

/**
 * Header wallet-connect control. Disconnected → a "Connect wallet" menu offering the real
 * browser wallet (Lace) and a local dev seed wallet. Connected → the address + the wallet
 * kind + a copy/disconnect menu. The connection is the wallet the buy/cancel flow + holdings
 * use (Lace builds offers via makeIntent; the local seed wallet is the dev fallback).
 */
export function WalletButton() {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const undeployed = w.networkId === "undeployed";
  const kindLabel = w.kind === "injected" ? "Browser wallet" : w.kind === "local" ? "Local wallet" : "Wallet";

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
            <div className="wallet__head">{kindLabel}{w.networkId ? ` · ${w.networkId}` : ""}</div>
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
          <button type="button" className="wallet__item" onClick={() => { void w.connect({ kind: "injected" }); setOpen(false); }}>
            Browser wallet (Lace)
          </button>
          <div className="wallet__note">Builds your purchases in your own wallet. Fund it from the Faucet tab.</div>
          <button type="button" className="wallet__item" onClick={() => { void w.connect({ kind: "local" }); setOpen(false); }}>
            {undeployed ? "Local dev wallet" : "Local wallet (seed)"}
          </button>
          <div className="wallet__note">A generated seed wallet for local development.</div>
          {w.error ? <div className="wallet__err">{w.error}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
