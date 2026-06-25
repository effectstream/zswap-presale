import { useEffect, useState } from "react";
import { usePresaleClient } from "../client/context";
import { useWallet } from "../client/WalletContext";
import { myHoldings } from "../client/walletStore";
import type { TrackedCampaign } from "../client/syncApi";
import { Coin, Mono, shortHash, TokenAmount, tokenMeta } from "./primitives";

/**
 * "Your holdings" — the connected wallet's on-chain TOKENX balance across every
 * presale the node tracks (read straight from the wallet, no operator state). Chain-
 * only: holdings live in the buyer's own wallet, so they show here once connected.
 */
export function HoldingsPanel() {
  const client = usePresaleClient();
  const w = useWallet();
  const connected = w.status === "connected";
  const [campaigns, setCampaigns] = useState<TrackedCampaign[]>([]);
  const [tokens, setTokens] = useState<Record<string, bigint>>({});

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const cs = await client.listCampaigns();
        if (cancelled) return;
        setCampaigns(cs);
        if (connected) {
          const h = await myHoldings(cs.map((c) => c.contractAddress));
          if (!cancelled) setTokens(h.tokens);
        } else {
          setTokens({});
        }
      } catch {
        /* registry/wallet unavailable — show nothing */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, connected, w.address]);

  const held = campaigns.filter((c) => (tokens[c.contractAddress] ?? 0n) > 0n);

  return (
    <section className="zs-card pcard">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
        <span className="zs-tag">Your holdings</span>
      </div>

      {!connected ? (
        <p className="note">Connect your wallet (top-right) to see your holdings.</p>
      ) : held.length === 0 ? (
        <p className="note">No holdings yet — buy a presale from the Explore tab.</p>
      ) : (
        <div className="ss">
          {held.map((c) => {
            const meta = tokenMeta(c);
            return (
              <div key={c.contractAddress} className="ss__row">
                <span className="ss__who">
                  <Coin meta={meta} size="sm" /> {meta.name}{" "}
                  <Mono title={c.contractAddress}>{shortHash(c.contractAddress, 6, 4)}</Mono>
                </span>
                <TokenAmount
                  className="ss__amt"
                  style={{ color: "var(--accent)" }}
                  value={tokens[c.contractAddress] ?? 0n}
                  decimals={c.decimals}
                  symbol={meta.ticker}
                />
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
