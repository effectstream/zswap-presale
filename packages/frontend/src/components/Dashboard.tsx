import { BATCH_SIZE, MAX_BUYERS_PER_BLOCK } from "../types";
import type { HarnessState } from "../types";
import { Card, campaignNames, Empty, fmtTime, Mono, ProgressBar, shortHash, Stat, StatusBadge } from "./ui";

export function Dashboard({ state }: { state: HarnessState | null }) {
  const campaign = state?.campaign;
  const exchanges = state?.exchanges ?? [];
  const cancels = state?.cancels ?? [];
  const withdrawals = state?.withdrawals ?? [];
  const wallets = state?.wallets ?? [];
  const buyers = wallets.filter((w) => w.role === "buyer");
  const names = campaignNames(campaign);

  const tokensSold = campaign?.tokensSold ?? 0;
  const target = campaign?.targetTokens ?? 0;
  const threshold90 = campaign?.threshold90 ?? 0;
  const nightReceived = campaign?.nightReceived ?? 0;
  const vaultValue = campaign?.vaultValue ?? 0;
  const released = campaign?.nightMode === 1;

  return (
    <Card
      title="Presale"
      subtitle={state?.contractAddress ? <>Contract <Mono title={state.contractAddress}>{shortHash(state.contractAddress)}</Mono></> : "No contract deployed yet"}
      right={
        campaign ? (
          <span className="dash__badges">
            <StatusBadge status={campaign.status} />
            <span className="pill">{released ? "presale" : "pump.fun"}</span>
          </span>
        ) : null
      }
    >
      <div className="dash">
        <div className="dash__progress">
          <ProgressBar
            value={tokensSold}
            max={target}
            tone="accent"
            marker={threshold90 > 0 ? threshold90 : undefined}
            markerLabel={`90% self-serve threshold (${threshold90.toLocaleString()} ${names.token})`}
            label={
              <>
                {names.token} sold <strong>{tokensSold.toLocaleString()}</strong> / {target.toLocaleString()}{" "}
                <span className="muted">(90% mark @ {threshold90.toLocaleString()})</span>
              </>
            }
          />
          <ProgressBar
            value={nightReceived}
            max={vaultValue || nightReceived}
            tone="good"
            label={
              <>
                NIGHT banked <strong>{nightReceived.toLocaleString()}</strong> (vault {vaultValue.toLocaleString()})
              </>
            }
          />
        </div>

        <div className="stats">
          <Stat label={`Price (NIGHT/${names.token})`} value={campaign ? campaign.price.toLocaleString() : "—"} />
          <Stat label="NIGHT mode" value={campaign ? (released ? "Released" : "Locked") : "—"} sub={campaign ? (released ? "presale" : "pump.fun") : undefined} />
          <Stat label="Exchanges" value={exchanges.length} sub={`on-chain: ${campaign?.exchangeCount ?? 0}`} />
          <Stat label="Cancels" value={cancels.length} sub={`on-chain: ${campaign?.cancelCount ?? 0}`} />
          <Stat label="Buyer wallets" value={buyers.length} />
          <Stat
            label="Est. exchange blocks"
            value={buyers.length > 0 ? Math.ceil(buyers.length / BATCH_SIZE) : "—"}
            sub={`${BATCH_SIZE}/batch`}
          />
        </div>
      </div>

      <div className="dash__timelines">
        <div className="timeline">
          <h3 className="timeline__title">Exchange timeline</h3>
          {exchanges.length === 0 ? (
            <Empty>No exchanges yet.</Empty>
          ) : (
            <ol className="timeline__list">
              {exchanges.map((e, i) => (
                <li key={e.id} className="timeline__item">
                  <span className="timeline__dot" />
                  <span className="timeline__main">
                    Block {i + 1}: <strong>{e.buyers}</strong> buyers, {e.totalToken} {names.token}, {e.totalNight} NIGHT
                  </span>
                  <span className="timeline__meta">
                    <Mono title={e.blockHash}>{shortHash(e.blockHash)}</Mono> · {fmtTime(e.at)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="timeline">
          <h3 className="timeline__title">Cancel timeline</h3>
          {cancels.length === 0 ? (
            <Empty>No cancels yet.</Empty>
          ) : (
            <ol className="timeline__list">
              {cancels.map((c, i) => (
                <li key={c.id} className="timeline__item">
                  <span className="timeline__dot timeline__dot--good" />
                  <span className="timeline__main">
                    Block {i + 1}: <strong>{c.buyers}</strong> buyers, {c.totalToken} {names.token} → {c.totalNight} NIGHT
                  </span>
                  <span className="timeline__meta">
                    <Mono title={c.blockHash}>{shortHash(c.blockHash)}</Mono> · {fmtTime(c.at)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="timeline">
          <h3 className="timeline__title">Withdrawal timeline</h3>
          {withdrawals.length === 0 ? (
            <Empty>No withdrawals yet.</Empty>
          ) : (
            <ol className="timeline__list">
              {withdrawals.map((w, i) => (
                <li key={w.id} className="timeline__item">
                  <span className="timeline__dot" />
                  <span className="timeline__main">
                    Block {i + 1}: <strong>{w.totalNight}</strong> NIGHT drained to owner
                  </span>
                  <span className="timeline__meta">
                    <Mono title={w.blockHash}>{shortHash(w.blockHash)}</Mono> · {fmtTime(w.at)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>

      <p className="note">
        Block sizing: an exchange tx must fit in one block — measured ceiling is{" "}
        <strong>~{MAX_BUYERS_PER_BLOCK} buyer pairs</strong> alongside the exchange call; the harness uses{" "}
        <strong>{BATCH_SIZE} buyers/batch</strong> for headroom. The intermediary clears all pending offers in{" "}
        <code>ceil(buyers / {BATCH_SIZE})</code> blocks — driven by offer count, not token count.
      </p>
    </Card>
  );
}
