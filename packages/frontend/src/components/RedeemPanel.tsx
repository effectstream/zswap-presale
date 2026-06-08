import { api } from "../api";
import { useAction } from "../hooks/useAction";
import type { HarnessState } from "../types";
import { ActionStatus, campaignNames, Card, Empty, Mono, shortHash } from "./ui";

export function RedeemPanel({
  state,
  onChange,
}: {
  state: HarnessState | null;
  onChange: () => void;
}) {
  const campaign = state?.campaign;
  const complete = campaign?.status === 1;
  const redemptions = state?.redemptions ?? [];

  const redeem = useAction(api.redeem, onChange);
  const resultBatches = redeem.result?.batches ?? [];

  const names = campaignNames(campaign, true);

  return (
    <Card
      title="Redeem"
      subtitle={`Once the campaign is complete, buyers redeem their ${names.ticket} for ${names.token} (enabled at status = complete).`}
      accent="buyer"
      right={
        complete ? (
          <span className="pill pill--good">campaign complete</span>
        ) : (
          <span className="pill pill--muted">locked until complete</span>
        )
      }
    >
      <div className="form__actions">
        <button
          type="button"
          onClick={() => void redeem.run({})}
          disabled={redeem.pending || !complete}
          title={complete ? `Redeem ${names.ticket} → ${names.token}` : "Campaign must be complete to redeem"}
        >
          Redeem {names.ticket} → {names.token}
        </button>
        <ActionStatus
          pending={redeem.pending}
          error={redeem.error}
          ok={resultBatches.length ? `Redeemed in ${resultBatches.length} block${resultBatches.length === 1 ? "" : "s"}` : null}
        />
      </div>

      {!complete ? (
        <p className="note note--inline">
          Campaign status is <strong>{campaign ? statusName(campaign.status) : "unknown"}</strong>. Redemption unlocks
          when all {campaign?.targetTickets ?? "N"} {names.ticket} are minted.
        </p>
      ) : null}

      {resultBatches.length > 0 ? (
        <div className="batches">
          <h3 className="batches__title">Last redeem: {resultBatches.length} block(s)</h3>
          <div className="batches__grid">
            {resultBatches.map((b, i) => (
              <div key={i} className="batch batch--good">
                <div className="batch__head">Block {i + 1}</div>
                <div className="batch__stat">
                  <strong>{b.buyers}</strong> buyers
                </div>
                <div className="batch__stat">{b.totalTicket} tickets</div>
                <div className="batch__hash">
                  <Mono title={b.blockHash}>{shortHash(b.blockHash)}</Mono>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="batches">
        <h3 className="batches__title">Redemption history ({redemptions.length})</h3>
        {redemptions.length === 0 ? (
          <Empty>No redemptions yet.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th className="num">Buyers</th>
                  <th className="num">Tickets</th>
                  <th>Block</th>
                </tr>
              </thead>
              <tbody>
                {redemptions.map((r, i) => (
                  <tr key={r.id}>
                    <td>{i + 1}</td>
                    <td className="num">{r.buyers}</td>
                    <td className="num">{r.totalTicket.toLocaleString()}</td>
                    <td>
                      <Mono title={r.blockHash}>{shortHash(r.blockHash)}</Mono>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  );
}

function statusName(status: number): string {
  return status === 0 ? "open" : status === 1 ? "complete" : status === 2 ? "failed" : `#${status}`;
}
