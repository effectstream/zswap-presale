import { useState } from "react";
import { api } from "../api";
import { useAction } from "../hooks/useAction";
import type { HarnessState, Wallet } from "../types";
import { ActionStatus, campaignNames, Card, Empty, Mono, shortHash } from "./ui";

export function WalletsPanel({
  state,
  onChange,
}: {
  state: HarnessState | null;
  onChange: () => void;
}) {
  const wallets = state?.wallets ?? [];
  const master = wallets.find((w) => w.role === "master");
  const buyers = wallets.filter((w) => w.role === "buyer");
  const funders = wallets.filter((w) => w.role === "funder");
  const names = campaignNames(state?.campaign, true);

  // Batch-create form.
  const [count, setCount] = useState(8);
  const [minTickets, setMinTickets] = useState(1);
  const [maxTickets, setMaxTickets] = useState(20);

  // Single create + fund.
  const [singleLabel, setSingleLabel] = useState("");
  const [fundId, setFundId] = useState("");
  const [fundNight, setFundNight] = useState(50);

  const batch = useAction(api.walletsBatch, onChange);
  const createOne = useAction(api.createWallet, onChange);
  const fund = useAction(
    (id: string, night: number) => api.fundWallet(id, { night }),
    onChange,
  );

  return (
    <Card
      title="Wallets"
      subtitle="Buyers hold NIGHT and intended ticket counts; the operator + funders hold DUST (fees), not NIGHT."
      right={
        <>
          <span className="pill">{buyers.length} buyers</span>
          {funders.length > 0 ? <span className="pill pill--good">{funders.length} funders</span> : null}
        </>
      }
    >
      <div className="forms">
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void batch.run({ count, minTickets, maxTickets });
          }}
        >
          <div className="form__title">Batch create buyers</div>
          <div className="form__row">
            <label>
              Count
              <input type="number" min={1} value={count} onChange={(e) => setCount(+e.target.value)} />
            </label>
            <label>
              Min tickets
              <input type="number" min={1} value={minTickets} onChange={(e) => setMinTickets(+e.target.value)} />
            </label>
            <label>
              Max tickets
              <input type="number" min={1} value={maxTickets} onChange={(e) => setMaxTickets(+e.target.value)} />
            </label>
          </div>
          <div className="form__actions">
            <button type="submit" disabled={batch.pending}>
              Create {count} wallet{count === 1 ? "" : "s"}
            </button>
            <ActionStatus
              pending={batch.pending}
              error={batch.error}
              ok={batch.result ? `Created ${batch.result.wallets.length}` : null}
            />
          </div>
        </form>

        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void createOne.run(singleLabel ? { label: singleLabel } : {});
          }}
        >
          <div className="form__title">Create one wallet</div>
          <div className="form__row">
            <label className="form__grow">
              Label (optional)
              <input type="text" value={singleLabel} placeholder="buyer-vip" onChange={(e) => setSingleLabel(e.target.value)} />
            </label>
          </div>
          <div className="form__actions">
            <button type="submit" disabled={createOne.pending}>
              Create
            </button>
            <ActionStatus pending={createOne.pending} error={createOne.error} ok={createOne.result ? "Created" : null} />
          </div>
        </form>

        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            if (fundId) void fund.run(fundId, fundNight);
          }}
        >
          <div className="form__title">Fund a wallet</div>
          <div className="form__row">
            <label className="form__grow">
              Wallet
              <select value={fundId} onChange={(e) => setFundId(e.target.value)}>
                <option value="">Select wallet…</option>
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.label} ({w.role})
                  </option>
                ))}
              </select>
            </label>
            <label>
              NIGHT
              <input type="number" min={0} value={fundNight} onChange={(e) => setFundNight(+e.target.value)} />
            </label>
          </div>
          <div className="form__actions">
            <button type="submit" disabled={fund.pending || !fundId}>
              Fund
            </button>
            <ActionStatus pending={fund.pending} error={fund.error} ok={fund.result !== null ? "Funded" : null} />
          </div>
        </form>
      </div>

      {wallets.length === 0 ? (
        <Empty>No wallets yet. Create the master via the harness, then batch-create buyers.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Label</th>
                <th>Role</th>
                <th>Shielded address</th>
                <th className="num">NIGHT</th>
                <th className="num">{names.ticket}</th>
                <th className="num">{names.token}</th>
              </tr>
            </thead>
            <tbody>
              {master ? <WalletRow key={master.id} w={master} names={names} /> : null}
              {funders.map((w) => (
                <WalletRow key={w.id} w={w} names={names} />
              ))}
              {buyers.map((w) => (
                <WalletRow key={w.id} w={w} names={names} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function WalletRow({ w, names }: { w: Wallet; names: { ticket: string; token: string } }) {
  const isMaster = w.role === "master";
  const isFunder = w.role === "funder";
  // Master + funders pay fees in DUST and don't hold campaign NIGHT.
  const dustRole = isMaster || isFunder;
  const rowClass = isMaster ? "row--master" : isFunder ? "row--funder" : undefined;
  return (
    <tr className={rowClass}>
      <td>
        {w.label}
        {isMaster ? <span className="tag tag--operator">operator</span> : null}
        {isFunder ? <span className="tag tag--funder">funder</span> : null}
      </td>
      <td>
        {w.role}
        {dustRole ? (
          <span className={`dust ${w.hasDust ? "dust--ok" : "dust--off"}`} title={w.hasDust ? "Holds DUST — can submit / pay fees" : "No DUST yet — cannot submit"}>
            {w.hasDust ? "● dust" : "○ no dust"}
          </span>
        ) : null}
      </td>
      <td>
        <Mono title={w.shieldedAddress}>{shortHash(w.shieldedAddress, 10, 6)}</Mono>
      </td>
      <td className="num">{dustRole ? <span className="muted">DUST only</span> : w.night.toLocaleString()}</td>
      <td className="num" title={`${w.tickets.toLocaleString()} ${names.ticket}`}>{w.tickets.toLocaleString()}</td>
      <td className="num" title={`${w.tokens.toLocaleString()} ${names.token}`}>{w.tokens.toLocaleString()}</td>
    </tr>
  );
}
