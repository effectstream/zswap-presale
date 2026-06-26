import { useEffect, useState } from "react";
import { useWallet } from "../client/WalletContext";
import { listCampaigns } from "../client/syncApi";
import { myHoldings } from "../client/walletStore";
import { tokenswapAddress } from "../client/tokenswapClient";
import { Icon } from "./icons";
import { Mono, shortHash, TokenAmount, tokenMeta } from "./primitives";

/** Connected-wallet balances shown in the dropdown: NIGHT, USDMx (the payment token), and
    any held presale tokens. Fetched once when the menu opens (reuses myHoldings — USDMx is
    just the tokenswap address's tokenXColor). Best-effort: shows what it can, ignores errors. */
function WalletBalances() {
  const [rows, setRows] = useState<{ label: string; sub?: string; amount: bigint; decimals: number }[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [tsAddr, campaigns] = await Promise.all([
          tokenswapAddress().catch(() => ""),
          listCampaigns().catch(() => []),
        ]);
        const addrs = [tsAddr, ...campaigns.map((c) => c.contractAddress)].filter(Boolean);
        const h = await myHoldings(addrs);
        if (cancelled) return;
        // NIGHT + USDMx are whole units in this app (decimals 0). Presale tokens are stored in
        // BASE units, so each row carries the campaign's decimals → TokenAmount divides correctly.
        const out: { label: string; sub?: string; amount: bigint; decimals: number }[] = [
          { label: "NIGHT", amount: h.night, decimals: 0 },
          { label: "USDMx", amount: tsAddr ? h.tokens[tsAddr] ?? 0n : 0n, decimals: 0 },
        ];
        for (const c of campaigns) {
          const amt = h.tokens[c.contractAddress] ?? 0n;
          if (amt > 0n)
            out.push({ label: tokenMeta(c).ticker, sub: shortHash(c.contractAddress, 5, 4), amount: amt, decimals: c.decimals });
        }
        setRows(out);
      } catch {
        if (!cancelled) setRows([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div style={{ padding: "8px 12px", borderBottom: "1px solid var(--line-2)" }}>
      {rows === null ? (
        <div className="wallet__note" style={{ margin: 0 }}>Loading balances…</div>
      ) : (
        rows.map((r, i) => (
          <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13, padding: "2px 0" }}>
            <span style={{ color: "var(--ink-2)" }}>
              {r.label}
              {r.sub ? <span style={{ opacity: 0.55 }}> · {r.sub}</span> : null}
            </span>
            <TokenAmount value={r.amount} decimals={r.decimals} style={{ fontWeight: 600 }} />
          </div>
        ))
      )}
    </div>
  );
}

/**
 * Header wallet-connect control. Disconnected → a "Connect wallet" button that brings up the
 * built-in ZSwap Wallet's connect popup. Connected → the address + a copy/disconnect menu. The
 * connection is the persistent, per-network seed wallet the buy/faucet flows + holdings use.
 *
 * `connectPromptOpen` (shared via the wallet context) is the connect trigger: the header button
 * and other CTAs (Commit / Faucet / Deploy) flip it true, and the effect below fires connect()
 * (which shows the wallet approval popup). One wallet, one flow, on every network.
 */
export function WalletButton() {
  const w = useWallet();
  const [open, setOpen] = useState(false);

  // Any CTA that flips connectPromptOpen → fire the wallet connect (shows the approval popup).
  useEffect(() => {
    if (!w.connectPromptOpen) return;
    if (w.status === "connecting" || w.status === "connected") {
      w.setConnectPromptOpen(false);
      return;
    }
    w.setConnectPromptOpen(false);
    void w.connect();
  }, [w.connectPromptOpen, w.status]); // eslint-disable-line react-hooks/exhaustive-deps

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
            <div className="wallet__head">ZSwap Wallet{w.networkId ? ` · ${w.networkId}` : ""}</div>
            <WalletBalances />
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

  // idle / error — a single connect affordance. Clicking flips connectPromptOpen, which the
  // effect above turns into a connect() (and the wallet approval popup). The built-in wallet
  // works on every network, so there's no extension discovery / install hints anymore.
  return (
    <div className="wallet">
      <button type="button" className="zs-btn zs-btn--ghost" onClick={() => w.setConnectPromptOpen(true)}>
        <Icon.shield /> Connect wallet
      </button>
      {w.error ? <div className="wallet__err" style={{ position: "absolute", right: 0, marginTop: 6 }}>{w.error}</div> : null}
    </div>
  );
}
