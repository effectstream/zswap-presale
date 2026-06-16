import { useState } from "react";
import { useWallet } from "../client/WalletContext";
import { faucetFund, holdingsFor } from "../client/walletStore";
import { Icon } from "./icons";
import { Mono, fmt, shortHash } from "./primitives";

// Public Midnight faucets for the test networks (keyed by networkId).
const PUBLIC_FAUCETS: Record<string, { label: string; url: string }> = {
  preprod: { label: "Pre-prod", url: "https://faucet.preprod.midnight.network/" },
  preview: { label: "Preview", url: "https://faucet.preview.midnight.network/" },
};

const FAUCET_NIGHT = 1000n;

/**
 * Faucet section — where buyers get NIGHT, shown per network:
 *   - undeployed: a working dev faucet (the operator funds the connected wallet).
 *   - preprod / preview: a link to the matching public Midnight faucet.
 *   - mainnet: nothing (the header tab is hidden too).
 */
export function Faucet() {
  const w = useWallet();
  const net = w.networkId;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function fund() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await faucetFund(FAUCET_NIGHT);
      setMsg(`Sent ${fmt(Number(FAUCET_NIGHT))} NIGHT — syncing to your wallet…`);
      // best-effort balance read once it lands
      setTimeout(() => {
        holdingsFor("")
          .then((h) => setMsg(`Funded — wallet balance ~${fmt(Number(h.night))} NIGHT`))
          .catch(() => {});
      }, 6000);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const connected = w.status === "connected" && !!w.address;

  return (
    <section className="zs-card pcard">
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <Icon.spark style={{ color: "var(--accent)" }} />
        <span className="pcard__name" style={{ fontSize: 17 }}>Get NIGHT</span>
      </div>
      <p className="pcard__desc" style={{ margin: "6px 0 14px" }}>
        Buying a presale spends shielded <b>NIGHT</b>
        {net ? <> — this node is on <b>{net}</b>.</> : "."}
      </p>

      {/* The wallet to fund */}
      {connected ? (
        <div className="diag" style={{ marginBottom: 14 }}>
          <div className="diag__row">
            <span className="diag__label">Your wallet</span>
            <Mono title={w.address ?? undefined}>{shortHash(w.address, 12, 6)}</Mono>
          </div>
        </div>
      ) : (
        <div className="note" style={{ marginBottom: 14 }}>
          Connect a wallet first (top-right) — that's the address you'll fund.
        </div>
      )}

      {net === "undeployed" ? (
        <>
          <div className="zs-field-label" style={{ marginBottom: 8 }}>Dev faucet</div>
          <div className="form__actions">
            <button type="button" className="zs-btn zs-btn--primary zs-btn--sm" onClick={() => void fund()} disabled={busy || !connected}>
              {busy ? "Funding…" : `Fund my wallet · ${fmt(Number(FAUCET_NIGHT))} NIGHT`}
            </button>
          </div>
          <p className="note" style={{ marginTop: 10 }}>
            On the local <b>undeployed</b> network the operator funds your wallet directly. (Buys also
            auto-fund the exact NIGHT they need, so you can purchase a gate-free / post-90% sale right away.)
          </p>
        </>
      ) : net && PUBLIC_FAUCETS[net] ? (
        <>
          <div className="zs-field-label" style={{ marginBottom: 8 }}>{PUBLIC_FAUCETS[net].label} faucet</div>
          <div className="form__actions">
            <a className="zs-btn zs-btn--primary zs-btn--sm" href={PUBLIC_FAUCETS[net].url} target="_blank" rel="noopener noreferrer">
              Open {PUBLIC_FAUCETS[net].label} faucet ↗
            </a>
          </div>
          <p className="note" style={{ marginTop: 10 }}>
            Request NIGHT to your wallet address{connected ? " (above)" : ""}, then come back and buy from the Explore tab.
          </p>
        </>
      ) : (
        <p className="note">No faucet for this network.</p>
      )}

      {msg ? <div className="action-status action-status--ok" style={{ marginTop: 10 }}>{msg}</div> : null}
      {err ? <div className="buy__err" style={{ marginTop: 10 }}>{err}</div> : null}
    </section>
  );
}
