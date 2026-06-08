import { BATCH_SIZE, MAX_BUYERS_PER_BLOCK } from "../types";
import type { HarnessState } from "../types";
import { Card, campaignNames, Empty, fmtTime, Mono, ProgressBar, shortHash, Stat, StatusBadge } from "./ui";

export function Dashboard({ state }: { state: HarnessState | null }) {
  const campaign = state?.campaign;
  const settlements = state?.settlements ?? [];
  const redemptions = state?.redemptions ?? [];
  const wallets = state?.wallets ?? [];
  const buyers = wallets.filter((w) => w.role === "buyer");
  const names = campaignNames(campaign);

  const ticketsMinted = campaign?.ticketsMinted ?? 0;
  const target = campaign?.targetTickets ?? 0;
  const nightReceived = campaign?.nightReceived ?? 0;
  const vaultValue = campaign?.vaultValue ?? 0;

  return (
    <Card
      title="Campaign"
      subtitle={state?.contractAddress ? <>Contract <Mono title={state.contractAddress}>{shortHash(state.contractAddress)}</Mono></> : "No contract deployed yet"}
      right={campaign ? <StatusBadge status={campaign.status} /> : null}
    >
      <div className="dash">
        <div className="dash__progress">
          <ProgressBar
            value={ticketsMinted}
            max={target}
            tone="accent"
            label={
              <>
                {names.ticket} minted <strong>{ticketsMinted.toLocaleString()}</strong> / {target.toLocaleString()}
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
          <Stat label={`Price (NIGHT/${names.ticket.toLowerCase()})`} value={campaign ? campaign.price.toLocaleString() : "—"} />
          <Stat label={`${names.token} redeemed`} value={(campaign?.ticketsRedeemed ?? 0).toLocaleString()} />
          <Stat label="Settlements" value={settlements.length} sub={`on-chain: ${campaign?.settlements ?? 0}`} />
          <Stat label="Redemptions" value={redemptions.length} />
          <Stat label="Buyer wallets" value={buyers.length} />
          <Stat
            label="Est. settle blocks"
            value={buyers.length > 0 ? Math.ceil(buyers.length / BATCH_SIZE) : "—"}
            sub={`${BATCH_SIZE}/batch`}
          />
        </div>
      </div>

      <div className="dash__timelines">
        <div className="timeline">
          <h3 className="timeline__title">Settlement timeline</h3>
          {settlements.length === 0 ? (
            <Empty>No settlements yet.</Empty>
          ) : (
            <ol className="timeline__list">
              {settlements.map((s, i) => (
                <li key={s.id} className="timeline__item">
                  <span className="timeline__dot" />
                  <span className="timeline__main">
                    Block {i + 1}: <strong>{s.buyers}</strong> buyers, {s.totalToken} {names.ticket}, {s.totalNight} NIGHT
                  </span>
                  <span className="timeline__meta">
                    <Mono title={s.blockHash}>{shortHash(s.blockHash)}</Mono> · {fmtTime(s.at)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="timeline">
          <h3 className="timeline__title">Redemption timeline</h3>
          {redemptions.length === 0 ? (
            <Empty>No redemptions yet.</Empty>
          ) : (
            <ol className="timeline__list">
              {redemptions.map((r, i) => (
                <li key={r.id} className="timeline__item">
                  <span className="timeline__dot timeline__dot--good" />
                  <span className="timeline__main">
                    Block {i + 1}: <strong>{r.buyers}</strong> buyers, {r.totalTicket} {names.ticket} → {names.token}
                  </span>
                  <span className="timeline__meta">
                    <Mono title={r.blockHash}>{shortHash(r.blockHash)}</Mono> · {fmtTime(r.at)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>

      <p className="note">
        Block sizing: a settlement tx must fit in one block — measured ceiling is{" "}
        <strong>~{MAX_BUYERS_PER_BLOCK} buyer pairs</strong> alongside the settle call; the harness uses{" "}
        <strong>{BATCH_SIZE} buyers/batch</strong> for headroom. A campaign of N {names.ticket} settles in{" "}
        <code>ceil(buyers / {BATCH_SIZE})</code> blocks — driven by offer count, not ticket count.
      </p>
    </Card>
  );
}
