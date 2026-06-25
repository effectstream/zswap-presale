import { useEffect, useState } from "react";
import { usePresaleClient } from "../client/context";
import { useWallet } from "../client/WalletContext";
import type { TrackedCampaign } from "../client/syncApi";
import { Coin, CopyText, Progress, StatusBadge, tokenMeta } from "./primitives";

const POLL_MS = 5000;

/**
 * "Presales you deployed" — presales whose on-chain `deployer` matches the connected wallet.
 * The deployer is captured at deploy time (a connected wallet is required to deploy, and the
 * track endpoint rejects an empty wallet), so this is the authoritative association.
 * "View" links across to the Explore detail.
 */
export function MyDeployedPresales({ onView }: { onView?: (address: string) => void }) {
  const client = usePresaleClient();
  const w = useWallet();
  const [campaigns, setCampaigns] = useState<TrackedCampaign[]>([]);

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const cs = await client.listCampaigns();
        if (!cancelled) setCampaigns(cs);
      } catch {
        /* registry unavailable — keep last known */
      }
    };
    void tick();
    const h = setInterval(() => void tick(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(h);
    };
  }, [client]);

  const mine = w.address ? campaigns.filter((c) => c.deployer && c.deployer === w.address) : [];

  // Hidden entirely when there's nothing to show (not connected, or this wallet deployed none).
  if (mine.length === 0) return null;

  return (
    <section className="zs-card pcard">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
        <span className="zs-tag">Presales you deployed</span>
        <span className="zs-num explore__count">{mine.length}</span>
      </div>

      <ul className="explore__items">
        {mine.map((c) => {
          const meta = tokenMeta(c);
          return (
            <li key={c.contractAddress} className="mydep__row">
              <Coin meta={meta} size="sm" />
              <div className="mydep__main">
                <div className="mydep__top">
                  <span className="explore__itemname">
                    {meta.name} <span style={{ color: "var(--ink-3)", fontWeight: 600 }}>· {meta.ticker}</span>
                  </span>
                  <StatusBadge status={c.status} />
                </div>
                <CopyText value={c.contractAddress} short />
                <Progress value={c.tokensSold} max={c.targetTokens} unit={meta.ticker} />
              </div>
              {onView ? (
                <button type="button" className="zs-btn zs-btn--ghost zs-btn--sm mydep__view" onClick={() => onView(c.contractAddress)}>
                  View
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
