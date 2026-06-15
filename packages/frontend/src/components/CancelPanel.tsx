import { api } from "../api";
import { useAction } from "../hooks/useAction";
import type { HarnessState } from "../types";
import { ActionStatus, campaignNames, Card, Empty, Mono, shortHash } from "./ui";

export function CancelPanel({
  state,
  onChange,
}: {
  state: HarnessState | null;
  onChange: () => void;
}) {
  const campaign = state?.campaign;
  // Cancels are only allowed while the sale is open (status === 0). Once it locks
  // (status === 1) at N·P NIGHT, holders can no longer return TOKENX.
  const open = campaign?.status === 0;
  const cancels = state?.cancels ?? [];
  const names = campaignNames(campaign, true);

  // Cancel ALL holders (api.cancel() with no walletIds).
  const cancel = useAction(() => api.cancel(), onChange);
  const resultBatches = cancel.result?.batches ?? [];

  return (
    <Card
      title="Cancel"
      subtitle={`Holders return ${names.token} → NIGHT refund. Allowed while the sale is open; disabled once it locks.`}
      accent="buyer"
      right={
        open ? (
          <span className="pill pill--good">sale open</span>
        ) : (
          <span className="pill pill--muted">sale locked</span>
        )
      }
    >
      <div className="form__actions">
        <button
          type="button"
          onClick={() => void cancel.run()}
          disabled={cancel.pending || !open}
          title={open ? `Return ${names.token} → NIGHT refund` : "Sale is locked — cancels are closed"}
        >
          Cancel {names.token} → NIGHT
        </button>
        <ActionStatus
          pending={cancel.pending}
          error={cancel.error}
          ok={resultBatches.length ? `Cancelled in ${resultBatches.length} block${resultBatches.length === 1 ? "" : "s"}` : null}
        />
      </div>

      {!open ? (
        <p className="note note--inline">
          The sale is <strong>locked</strong> (reached N·P NIGHT). Cancels are only available while the sale is open.
        </p>
      ) : null}

      {resultBatches.length > 0 ? (
        <div className="batches">
          <h3 className="batches__title">Last cancel: {resultBatches.length} block(s)</h3>
          <div className="batches__grid">
            {resultBatches.map((b, i) => (
              <div key={i} className="batch batch--good">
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
        <h3 className="batches__title">Cancel history ({cancels.length})</h3>
        {cancels.length === 0 ? (
          <Empty>No cancels yet.</Empty>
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
                {cancels.map((c, i) => (
                  <tr key={c.id}>
                    <td>{i + 1}</td>
                    <td className="num">{c.buyers}</td>
                    <td className="num">{c.totalToken.toLocaleString()}</td>
                    <td className="num">{c.totalNight.toLocaleString()}</td>
                    <td>
                      <Mono title={c.blockHash}>{shortHash(c.blockHash)}</Mono>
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
