import type { HarnessState, Wallet } from "../types";
import { Card, campaignNames, ConnIndicator, Empty, Mono, shortHash } from "./ui";
import { Dashboard } from "./Dashboard";
import { EventLog } from "./EventLog";

/**
 * The persistent, READ-ONLY right-hand column: the contract / chain's state.
 *
 * Strictly no writes — every button/form lives in the actor tabs. The only control
 * here is "Refresh", which is a read (re-polls /api/state). Accented in the contract
 * color (violet) since it reflects on-chain truth, not any single actor's actions.
 */
export function ChainColumn({
  state,
  connected,
  loading,
  lastUpdated,
  refresh,
}: {
  state: HarnessState | null;
  connected: boolean;
  loading: boolean;
  lastUpdated: number | null;
  refresh: () => void;
}) {
  return (
    <aside className="chain" aria-label="Chain state (read-only)">
      <div className="chain__head">
        <div className="chain__heading">
          <span className="chain__dot" aria-hidden />
          <span className="chain__title">Chain state</span>
          <span className="chain__tag">read-only</span>
        </div>
        <div className="chain__conn">
          <ConnIndicator connected={connected} loading={loading} lastUpdated={lastUpdated} />
          <button type="button" className="btn--ghost" onClick={refresh} title="Re-poll /api/state (read-only)">
            Refresh
          </button>
        </div>
      </div>

      <Dashboard state={state} />
      <FunderPool state={state} />
      <BalanceSummary state={state} />
      <EventLog />
    </aside>
  );
}

/** Funder-pool status: which fee-paying wallets hold DUST and can submit in parallel. */
function FunderPool({ state }: { state: HarnessState | null }) {
  const wallets = state?.wallets ?? [];
  // The pool = the genesis master + secondary funders (all fee-payers).
  const pool = wallets.filter((w) => w.role === "master" || w.role === "funder");
  const dustReady = pool.filter((w) => w.hasDust);

  return (
    <Card
      title="Funder pool"
      subtitle="Fee-paying wallets (master + funders). Those holding DUST can submit / pay fees in parallel."
      accent="funder"
      right={<span className="pill pill--good">{dustReady.length}/{pool.length} dust-ready</span>}
    >
      {pool.length === 0 ? (
        <Empty>No funder pool yet — the harness seeds it at startup.</Empty>
      ) : (
        <ul className="funders">
          {pool.map((w) => (
            <li key={w.id} className="funders__item">
              <span className="funders__label">
                {w.label}
                {w.role === "master" ? <span className="tag tag--operator">operator</span> : null}
              </span>
              <span className={`dust ${w.hasDust ? "dust--ok" : "dust--off"}`}>
                {w.hasDust ? "● dust" : "○ no dust"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Compact per-wallet balance summary (buyers), name-aware. */
function BalanceSummary({ state }: { state: HarnessState | null }) {
  const wallets = state?.wallets ?? [];
  const buyers = wallets.filter((w) => w.role === "buyer");
  const names = campaignNames(state?.campaign, true);

  const totalNight = buyers.reduce((s, w) => s + (w.night || 0), 0);
  const totalTickets = buyers.reduce((s, w) => s + (w.tickets || 0), 0);
  const totalTokens = buyers.reduce((s, w) => s + (w.tokens || 0), 0);

  return (
    <Card
      title="Buyer balances"
      subtitle="Live per-buyer balances from chain."
      accent="buyer"
      right={<span className="pill">{buyers.length} buyers</span>}
    >
      {buyers.length === 0 ? (
        <Empty>No buyers yet. Create some in the Wallets tab.</Empty>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Buyer</th>
                  <th className="num">NIGHT</th>
                  <th className="num">{names.ticket}</th>
                  <th className="num">{names.token}</th>
                </tr>
              </thead>
              <tbody>
                {buyers.map((w) => (
                  <BalanceRow key={w.id} w={w} names={names} />
                ))}
                <tr className="row--total">
                  <td>Total ({buyers.length})</td>
                  <td className="num">{totalNight.toLocaleString()}</td>
                  <td className="num">{totalTickets.toLocaleString()}</td>
                  <td className="num">{totalTokens.toLocaleString()}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

function BalanceRow({ w, names }: { w: Wallet; names: { ticket: string; token: string } }) {
  return (
    <tr>
      <td title={w.shieldedAddress}>
        {w.label} <Mono title={w.shieldedAddress}>{shortHash(w.shieldedAddress, 6, 4)}</Mono>
      </td>
      <td className="num val--buyer">{w.night.toLocaleString()}</td>
      <td className="num" title={`${w.tickets.toLocaleString()} ${names.ticket}`}>{w.tickets.toLocaleString()}</td>
      <td className="num" title={`${w.tokens.toLocaleString()} ${names.token}`}>{w.tokens.toLocaleString()}</td>
    </tr>
  );
}
