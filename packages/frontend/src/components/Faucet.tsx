import { useEffect, useState } from "react";
import { Icon } from "./icons";

// Public Midnight faucets for the test networks. On the local `undeployed` network
// there's no public faucet — the operator service funds buyers' purchases directly.
const FAUCETS: ReadonlyArray<{ id: string; label: string; url: string }> = [
  { id: "preprod", label: "Pre-prod", url: "https://faucet.preprod.midnight.network/" },
  { id: "preview", label: "Preview", url: "https://faucet.preview.midnight.network/" },
];

/**
 * Faucet section — where buyers get NIGHT to spend. The affordance depends on the
 * network the sync-node is on (read from /sync/api/midnight/config):
 *   - undeployed (local dev): purchases are auto-funded by the operator faucet.
 *   - preprod / preview / other: link out to the public Midnight faucet.
 */
export function Faucet() {
  const [networkId, setNetworkId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/sync/api/midnight/config", { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => {
        if (!cancelled && c) setNetworkId(String(c.networkId ?? ""));
      })
      .catch(() => {
        /* config unavailable — fall back to showing all faucets */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const isUndeployed = networkId === "undeployed";

  return (
    <section className="zs-card pcard">
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <Icon.spark style={{ color: "var(--accent)" }} />
        <span className="pcard__name" style={{ fontSize: 17 }}>Get NIGHT</span>
      </div>
      <p className="pcard__desc" style={{ margin: "6px 0 14px" }}>
        Buying a presale spends shielded <b>NIGHT</b>. How you top up depends on the network
        {networkId ? <> — this node is on <b>{networkId}</b>.</> : "."}
      </p>

      {isUndeployed ? (
        <div className="note" style={{ lineHeight: 1.5 }}>
          On the local <b>undeployed</b> dev network there's no public faucet — each purchase is
          <b> auto-funded by the operator faucet</b>, so you can buy a gate-free or post-90% sale
          directly from the Explore tab. No action needed here.
        </div>
      ) : (
        <>
          <div className="zs-field-label" style={{ marginBottom: 8 }}>Public Midnight faucets</div>
          <div className="form__actions">
            {FAUCETS.map((f) => (
              <a
                key={f.id}
                className={`zs-btn zs-btn--sm${networkId === f.id ? " zs-btn--primary" : ""}`}
                href={f.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {f.label} faucet ↗
              </a>
            ))}
          </div>
          <p className="note" style={{ marginTop: 12 }}>
            Open the faucet for your network, request NIGHT to your Midnight wallet address, then
            come back and buy from the Explore tab.
          </p>
        </>
      )}
    </section>
  );
}
