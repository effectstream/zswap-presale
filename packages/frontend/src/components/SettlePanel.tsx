import { BATCH_SIZE } from "../types";
import { api } from "../api";
import { useAction } from "../hooks/useAction";
import type { HarnessState } from "../types";
import { ActionStatus, Card, Empty, Mono, shortHash } from "./ui";

export function SettlePanel({
  state,
  onChange,
}: {
  state: HarnessState | null;
  onChange: () => void;
}) {
  const offers = state?.offers ?? [];
  const pending = offers.filter((o) => o.status === "pending" && o.kind !== "redeem");
  const settlements = state?.settlements ?? [];

  const settle = useAction(api.settle, onChange);

  const expectedBlocks = pending.length > 0 ? Math.ceil(pending.length / BATCH_SIZE) : 0;
  const resultBatches = settle.result?.batches ?? [];

  return (
    <Card
      title="Settle"
      subtitle="Operator merges pending buyer offers with the settle() call and submits — chunked into ≤16-buyer batches, one per block."
      accent="operator"
      right={<span className="pill">{pending.length} pending</span>}
    >
      <div className="form__actions">
        <button type="button" onClick={() => void settle.run()} disabled={settle.pending || pending.length === 0}>
          Settle all pending
        </button>
        <ActionStatus
          pending={settle.pending}
          error={settle.error}
          ok={resultBatches.length ? `Settled in ${resultBatches.length} block${resultBatches.length === 1 ? "" : "s"}` : null}
        />
      </div>

      {pending.length > 0 ? (
        <p className="note note--inline">
          {pending.length} pending offer{pending.length === 1 ? "" : "s"} → expected{" "}
          <strong>{expectedBlocks}</strong> block{expectedBlocks === 1 ? "" : "s"} ({BATCH_SIZE}/batch).
        </p>
      ) : null}

      {resultBatches.length > 0 ? (
        <div className="batches">
          <h3 className="batches__title">Last settle: {resultBatches.length} block(s)</h3>
          <div className="batches__grid">
            {resultBatches.map((b, i) => (
              <div key={i} className="batch batch--operator">
                <div className="batch__head">Block {i + 1}</div>
                <div className="batch__stat">
                  <strong>{b.buyers}</strong> buyers
                </div>
                <div className="batch__stat">{b.totalToken} tickets</div>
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
        <h3 className="batches__title">Settlement history ({settlements.length})</h3>
        {settlements.length === 0 ? (
          <Empty>No settlements recorded yet.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th className="num">Buyers</th>
                  <th className="num">Tickets</th>
                  <th className="num">NIGHT</th>
                  <th>Block</th>
                </tr>
              </thead>
              <tbody>
                {settlements.map((s, i) => (
                  <tr key={s.id}>
                    <td>{i + 1}</td>
                    <td className="num">{s.buyers}</td>
                    <td className="num">{s.totalToken.toLocaleString()}</td>
                    <td className="num">{s.totalNight.toLocaleString()}</td>
                    <td>
                      <Mono title={s.blockHash}>{shortHash(s.blockHash)}</Mono>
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
