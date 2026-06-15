import { useState, type ReactNode } from "react";
import { useHarnessState } from "./hooks/useHarnessState";
import { TabNav, type TabId } from "./components/TabNav";
import { ChainColumn } from "./components/ChainColumn";
import { WalletsPanel } from "./components/WalletsPanel";
import { DeployPanel } from "./components/DeployPanel";
import { OffersPanel } from "./components/OffersPanel";
import { ExchangePanel } from "./components/ExchangePanel";
import { CancelPanel } from "./components/CancelPanel";
import { WithdrawPanel } from "./components/WithdrawPanel";
import { EventLog } from "./components/EventLog";
import { ActorChip, ActorLegend, ConnIndicator } from "./components/ui";

export function App() {
  const { state, connected, error, loading, lastUpdated, refresh } = useHarnessState(3000);
  const [tab, setTab] = useState<TabId>("deploy");

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar__brand">
          <span className="topbar__logo" aria-hidden>
            ◐
          </span>
          <div>
            <h1 className="topbar__title">Midnight ZSwap Presale</h1>
            <p className="topbar__sub">Presale ops dashboard · thin client for the test harness</p>
          </div>
        </div>
        <div className="topbar__status">
          <ActorLegend />
          <ConnIndicator connected={connected} loading={loading} lastUpdated={lastUpdated} />
          <button type="button" className="btn--ghost" onClick={refresh} title="Refresh now">
            Refresh
          </button>
        </div>
      </header>

      {!connected ? (
        <div className="banner banner--error" role="alert">
          <strong>Harness not connected.</strong>{" "}
          {loading ? (
            "Connecting to the harness on /api…"
          ) : (
            <>
              Could not reach the test harness at <code>/api</code> (proxied to{" "}
              <code>http://127.0.0.1:3340</code>). Start it, then this dashboard reconnects automatically.
              {error ? <span className="banner__detail"> {error}</span> : null}
            </>
          )}
        </div>
      ) : null}

      <main className="shell">
        <section className="shell__main">
          <TabNav active={tab} onSelect={setTab} />
          <div className="shell__panels" role="tabpanel">
            {tab === "deploy" ? <DeployTab state={state} refresh={refresh} /> : null}
            {tab === "wallets" ? <WalletsTab state={state} refresh={refresh} /> : null}
            {tab === "exchange" ? <ExchangeTab state={state} refresh={refresh} /> : null}
            {tab === "cancel" ? <CancelTab state={state} refresh={refresh} /> : null}
            {tab === "withdraw" ? <WithdrawTab state={state} refresh={refresh} /> : null}
          </div>
        </section>

        <ChainColumn
          state={state}
          connected={connected}
          loading={loading}
          lastUpdated={lastUpdated}
          refresh={refresh}
        />
      </main>

      <EventLog />

      <footer className="footer">
        Polls <code>GET /api/state</code> every 3s · all Midnight/ZSwap/wallet operations run server-side in the
        harness. Writes live in the actor tabs; the right column is read-only chain state.
      </footer>
    </div>
  );
}

// ── Tabs (one per actor view) ───────────────────────────────────────────────
// A thin header tags each tab with its driving actor + a one-line description,
// then renders the existing panels unchanged underneath.

type TabProps = {
  state: ReturnType<typeof useHarnessState>["state"];
  refresh: () => void;
};

function TabHeader({ actor, children }: { actor: Parameters<typeof ActorChip>[0]["actor"]; children: ReactNode }) {
  return (
    <div className={`tabhead tabhead--${actor}`}>
      <ActorChip actor={actor} />
      <span className="tabhead__text">{children}</span>
    </div>
  );
}

function DeployTab({ state, refresh }: TabProps) {
  return (
    <div className="tabview" data-actor="operator">
      <TabHeader actor="operator">
        The operator deploys the presale contract, sets price &amp; supply, picks the NIGHT mode, and names the token.
      </TabHeader>
      <DeployPanel state={state} onChange={refresh} />
    </div>
  );
}

function WalletsTab({ state, refresh }: TabProps) {
  return (
    <div className="tabview" data-actor="buyer">
      <TabHeader actor="buyer">
        Buyers hold NIGHT and an intended token count. Funders (fee-payers) are shown distinctly with a DUST
        indicator.
      </TabHeader>
      <WalletsPanel state={state} onChange={refresh} />
    </div>
  );
}

function ExchangeTab({ state, refresh }: TabProps) {
  return (
    <div className="tabview" data-actor="operator">
      <TabHeader actor="operator">
        The intermediary gathers funded buyers, builds their NIGHT→TOKENX offers, then executes them in batches
        (the &quot;Start 90% flow&quot;).
      </TabHeader>
      <OffersPanel state={state} onChange={refresh} />
      <ExchangePanel state={state} onChange={refresh} />
    </div>
  );
}

function CancelTab({ state, refresh }: TabProps) {
  return (
    <div className="tabview" data-actor="buyer">
      <TabHeader actor="buyer">While the sale is open, holders may return their TOKENX for a NIGHT refund.</TabHeader>
      <CancelPanel state={state} onChange={refresh} />
    </div>
  );
}

function WithdrawTab({ state, refresh }: TabProps) {
  return (
    <div className="tabview" data-actor="operator">
      <TabHeader actor="operator">
        In released (presale) mode, the owner drains the vault once the sale locks. Disabled in pump.fun mode.
      </TabHeader>
      <WithdrawPanel state={state} onChange={refresh} />
    </div>
  );
}
