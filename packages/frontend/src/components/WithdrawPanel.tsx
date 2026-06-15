import { api } from "../api";
import { useAction } from "../hooks/useAction";
import type { HarnessState } from "../types";
import { ActionStatus, Card, Empty, fmtTime, Mono, shortHash } from "./ui";

export function WithdrawPanel({
  state,
  onChange,
}: {
  state: HarnessState | null;
  onChange: () => void;
}) {
  const campaign = state?.campaign;
  const withdrawals = state?.withdrawals ?? [];

  // The owner may drain the vault only when NIGHT is released (mode 1) AND the sale
  // has locked (status 1, i.e. all N·P NIGHT collected).
  const released = campaign?.nightMode === 1;
  const locked = campaign?.status === 1;
  const canWithdraw = released && locked;

  const withdraw = useAction(api.withdraw, onChange);
  const result = withdraw.result?.result;

  const disabledReason = !campaign
    ? "No presale deployed yet."
    : !released
      ? "NIGHT is locked (pump.fun mode) — it can never be withdrawn."
      : !locked
        ? "Sale is not complete yet — the vault unlocks once the sale locks."
        : null;

  return (
    <Card
      title="Withdraw"
      subtitle="The owner drains the vault. Available only in released (presale) mode once the sale has locked."
      accent="operator"
      right={
        canWithdraw ? (
          <span className="pill pill--good">withdrawable</span>
        ) : (
          <span className="pill pill--muted">locked</span>
        )
      }
    >
      <div className="form__actions">
        <button
          type="button"
          onClick={() => void withdraw.run()}
          disabled={withdraw.pending || !canWithdraw}
          title={canWithdraw ? "Drain the vault to the owner" : disabledReason ?? "Withdraw"}
        >
          Withdraw vault → owner
        </button>
        <ActionStatus
          pending={withdraw.pending}
          error={withdraw.error}
          ok={result ? `Withdrew ${result.totalNight.toLocaleString()} NIGHT` : null}
        />
      </div>

      {disabledReason ? <p className="note note--inline">{disabledReason}</p> : null}

      {campaign ? (
        <p className="note note--inline">
          Vault holds <strong>{campaign.vaultValue.toLocaleString()}</strong> NIGHT (banked{" "}
          {campaign.nightReceived.toLocaleString()}).
        </p>
      ) : null}

      <div className="batches">
        <h3 className="batches__title">Withdrawal history ({withdrawals.length})</h3>
        {withdrawals.length === 0 ? (
          <Empty>No withdrawals yet.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th className="num">NIGHT</th>
                  <th>Block</th>
                  <th>At</th>
                </tr>
              </thead>
              <tbody>
                {withdrawals.map((w, i) => (
                  <tr key={w.id}>
                    <td>{i + 1}</td>
                    <td className="num">{w.totalNight.toLocaleString()}</td>
                    <td>
                      <Mono title={w.blockHash}>{shortHash(w.blockHash)}</Mono>
                    </td>
                    <td>{fmtTime(w.at)}</td>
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
