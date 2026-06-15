import { api } from "../api";
import { useAction } from "../hooks/useAction";
import type { HarnessState } from "../types";
import { ActionStatus, campaignNames, Card, Empty, Mono, shortHash } from "./ui";

export function ExchangePanel({
  state,
  onChange,
}: {
  state: HarnessState | null;
  onChange: () => void;
}) {
  const campaign = state?.campaign;
  const offers = state?.offers ?? [];
  const pending = offers.filter((o) => o.status === "pending" && o.kind === "exchange");
  const exchanges = state?.exchanges ?? [];
  const names = campaignNames(campaign, true);

  // The intermediary executes ALL pending offers (api.exchange() with no walletIds).
  const exchange = useAction(() => api.exchange(), onChange);
  const resultBatches = exchange.result?.batches ?? [];

  const tokensSold = campaign?.tokensSold ?? 0;
  const threshold90 = campaign?.threshold90 ?? 0;
  const selfServeReached = threshold90 > 0 && tokensSold >= threshold90;

  return (
    <Card
      title="Exchange"
      subtitle={`The intermediary executes pending NIGHT→${names.token} offers in ≤16-buyer batches, one per block. This is the "Start 90% flow" trigger.`}
      accent="operator"
      right={<span className="pill">{pending.length} pending</span>}
    >
      <div className="form__actions">
        <button
          type="button"
          className="btn--primary"
          onClick={() => void exchange.run()}
          disabled={exchange.pending || pending.length === 0}
          title={pending.length === 0 ? "No pending offers to execute" : `Execute ${pending.length} pending offer(s)`}
        >
          Start 90% flow
        </button>
        <ActionStatus
          pending={exchange.pending}
          error={exchange.error}
          ok={resultBatches.length ? `Exchanged in ${resultBatches.length} block${resultBatches.length === 1 ? "" : "s"}` : null}
        />
      </div>

      <p className="note note--inline">
        {selfServeReached ? (
          <>
            <strong>{tokensSold.toLocaleString()}</strong> / {threshold90.toLocaleString()} 90% threshold reached — buyers
            may now self-serve their own NIGHT→{names.token} exchange.
          </>
        ) : (
          <>
            Sold <strong>{tokensSold.toLocaleString()}</strong> {names.token}; once it reaches the 90% threshold (
            {threshold90.toLocaleString()}) anyone may self-serve.
          </>
        )}
      </p>

      {resultBatches.length > 0 ? (
        <div className="batches">
          <h3 className="batches__title">Last exchange: {resultBatches.length} block(s)</h3>
          <div className="batches__grid">
            {resultBatches.map((b, i) => (
              <div key={i} className="batch batch--operator">
                <div className="batch__head">Block {i + 1}</div>
                <div className="batch__stat">
                  <strong>{b.buyers}</strong> buyers
                </div>
                <div className="batch__stat">{b.totalToken} {names.token}</div>
                <div className="batch__stat">{b.totalNight} NIGHT</div>
                <div className="batch__hash">
                  <Mono title={b.blockHash}>{shortHash(b.blockHash)}</Mono>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="batches">
        <h3 className="batches__title">Exchange history ({exchanges.length})</h3>
        {exchanges.length === 0 ? (
          <Empty>No exchanges recorded yet.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th className="num">Buyers</th>
                  <th className="num">{names.token}</th>
                  <th className="num">NIGHT</th>
                  <th>Block</th>
                </tr>
              </thead>
              <tbody>
                {exchanges.map((e, i) => (
                  <tr key={e.id}>
                    <td>{i + 1}</td>
                    <td className="num">{e.buyers}</td>
                    <td className="num">{e.totalToken.toLocaleString()}</td>
                    <td className="num">{e.totalNight.toLocaleString()}</td>
                    <td>
                      <Mono title={e.blockHash}>{shortHash(e.blockHash)}</Mono>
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
