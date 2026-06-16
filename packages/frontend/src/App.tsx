import { useState } from "react";
import { useHarnessState } from "./hooks/useHarnessState";
import { useBuyer } from "./hooks/useBuyer";
import { BuyPanel } from "./components/BuyPanel";
import { DeployPresale } from "./components/DeployPresale";
import { ExplorePresales } from "./components/ExplorePresales";
import { HoldingsPanel } from "./components/HoldingsPanel";
import { HowItWorks } from "./components/HowItWorks";
import { LogDrawer } from "./components/LogDrawer";
import { PresaleCard } from "./components/PresaleCard";
import { Mark, Icon } from "./components/icons";
import { ConnIndicator, tokenMeta } from "./components/primitives";

type Section = "presale" | "explore" | "mine" | "how";
const SECTIONS: ReadonlyArray<readonly [Section, string]> = [
  ["presale", "Presale"],
  ["explore", "Explore"],
  ["mine", "My Presales"],
  ["how", "How it works"],
];

/**
 * Buyer-first presale page. A reference-style pill-tab header switches between the
 * Presale (buy), My tickets (holdings) and How it works sections. Every operator/test
 * control (deploy, simulate buyers, run the batch, withdraw, cancel all) lives behind
 * subtle contextual "Advanced" disclosures, and logs + diagnostics live in a toggleable
 * right drawer — all hidden by default.
 */
export function App() {
  const { state, connected, error, loading, lastUpdated, refresh } = useHarnessState(3000);
  const buyer = useBuyer(state, refresh);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [section, setSection] = useState<Section>("presale");

  const meta = tokenMeta(state?.campaign);
  const hasCampaign = Boolean(state?.campaign);

  const hero =
    section === "presale"
      ? {
          t: hasCampaign ? `Prepurchase ${meta.name}` : "ZSwap Presale",
          s: hasCampaign ? `Commit NIGHT for shielded ${meta.ticker} — settles automatically at 90%.` : "No sale yet — deploy one from My Presales ▸ Deploy a presale.",
        }
      : section === "explore"
        ? { t: "Explore presales", s: "Every presale this node tracks — or paste a contract address to track a new one." }
        : section === "mine"
          ? { t: "My Presales", s: "Your holdings and refunds — or deploy a new presale." }
          : { t: "How it works", s: "The shielded presale lifecycle, end to end." };

  return (
    <div className="app">
      <header className="appbar">
        <div className="appbar__inner">
          <span className="brand" title="ZSwap presale">
            <Mark size={26} />
            <span style={{ display: "flex", flexDirection: "column", lineHeight: 1, gap: 2 }}>
              <span className="brand__eyebrow">zswap</span>
              <span className="zs-mark-word">pre<b>sale</b></span>
            </span>
          </span>

          <nav className="sectionnav" role="tablist" aria-label="Sections">
            {SECTIONS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={section === id}
                className={`sectionnav__tab${section === id ? " is-on" : ""}`}
                onClick={() => setSection(id)}
              >
                {label}
              </button>
            ))}
          </nav>

          <span className="appbar__spacer" />
          <ConnIndicator connected={connected} loading={loading} lastUpdated={lastUpdated} />
          <button type="button" className="zs-btn zs-btn--ghost drawer-toggle" onClick={() => setDrawerOpen(true)} title="Live activity & diagnostics">
            <Icon.list /> Logs
          </button>
        </div>
      </header>

      {!connected ? (
        <div className="banner" role="alert">
          <strong>Harness not connected.</strong>{" "}
          {loading ? (
            "Connecting to the harness on /api…"
          ) : (
            <>
              Could not reach the harness at <code>/api</code> (proxied to <code>http://127.0.0.1:3340</code>). Start it and
              this page reconnects automatically.
              {error ? <span className="banner__detail"> {error}</span> : null}
            </>
          )}
        </div>
      ) : null}

      <main className="main">
        {/* Gate on the first state snapshot so the contextual disclosures mount with
            real campaign data (defaultOpen={!campaign} would otherwise latch open
            against the pre-poll null state). */}
        {state ? (
          <>
            <div className="hero">
              <div>
                <h1 className="hero__title">{hero.t}</h1>
                <div className="hero__sub">{hero.s}</div>
              </div>
            </div>

            {section === "presale" ? (
              <div className="grid2">
                <div className="col">
                  <PresaleCard state={state} refresh={refresh} buyer={buyer} />
                </div>
                <div className="col col--buy">
                  <BuyPanel state={state} refresh={refresh} buyer={buyer} />
                </div>
              </div>
            ) : section === "explore" ? (
              <ExplorePresales globalState={state} refreshGlobal={refresh} />
            ) : section === "mine" ? (
              <div className="col-narrow">
                <HoldingsPanel state={state} refresh={refresh} buyer={buyer} />
                <DeployPresale state={state} refresh={refresh} />
              </div>
            ) : (
              <div className="col-narrow">
                <HowItWorks state={state} />
              </div>
            )}
          </>
        ) : (
          <p className="note" style={{ textAlign: "center", padding: "80px 0" }}>
            {connected || loading ? "Loading the presale…" : "Waiting for the harness…"}
          </p>
        )}
      </main>

      <LogDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} state={state} />
    </div>
  );
}
