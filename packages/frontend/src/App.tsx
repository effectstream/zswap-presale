import { useState } from "react";
import { useHarnessState } from "./hooks/useHarnessState";
import { DeployPresale } from "./components/DeployPresale";
import { ExplorePresales } from "./components/ExplorePresales";
import { Faucet } from "./components/Faucet";
import { HoldingsPanel } from "./components/HoldingsPanel";
import { MyDeployedPresales } from "./components/MyDeployedPresales";
import { HowItWorks } from "./components/HowItWorks";
import { Mark } from "./components/icons";
import { ConnIndicator } from "./components/primitives";
import { WalletButton } from "./components/WalletButton";
import { WalletPrompt } from "./components/WalletPrompt";
import { BusyOverlay } from "./components/BusyOverlay";
import { useWallet } from "./client/WalletContext";

type Section = "explore" | "mine" | "faucet" | "how";
const SECTIONS: ReadonlyArray<readonly [Section, string]> = [
  ["explore", "Explore"],
  ["mine", "My Presales"],
  ["faucet", "Faucet"],
  ["how", "How it works"],
];

/**
 * Buyer-first presale page. A reference-style pill-tab header switches between the
 * Explore (browse + buy any tracked presale), My Presales (holdings + deploy) and How
 * it works sections. Every operator/test control (deploy, simulate buyers, run the
 * batch, withdraw, cancel all) lives behind subtle contextual "Advanced" disclosures,
 * and logs + diagnostics live in a toggleable right drawer — all hidden by default.
 */
export function App() {
  const { state, connected, error, loading, refresh } = useHarnessState(3000);
  const { networkId } = useWallet();
  const [section, setSection] = useState<Section>("explore");
  // Cross-tab link: "View" on a deployed presale (My Presales) jumps to its Explore detail.
  const [exploreSelect, setExploreSelect] = useState<string | null>(null);
  const viewInExplore = (address: string) => {
    setExploreSelect(address);
    setSection("explore");
  };

  // No faucet on mainnet — you don't faucet real funds.
  const sections = SECTIONS.filter(([id]) => !(id === "faucet" && networkId === "mainnet"));

  const hero =
    section === "explore"
      ? { t: "Explore presales", s: "Browse and buy any presale this node tracks. New sales appear automatically when deployed." }
      : section === "mine"
        ? { t: "My Presales", s: "Your holdings and refunds — or deploy a new presale." }
        : section === "faucet"
          ? { t: "Faucet", s: "Mint USDMx to spend on a presale." }
          : { t: "How it works", s: "The shielded presale lifecycle, end to end." };

  return (
    <div className="app">
      <WalletPrompt />
      <BusyOverlay />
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
            {sections.map(([id, label]) => (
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
          <ConnIndicator connected={connected} loading={loading} />
          <WalletButton />
        </div>
      </header>

      {/* Only alarm on a *real* failure — i.e. once a fetch has actually resolved as a
          failure, or a previously-live connection dropped. During the very first attempt
          (`loading`) the header shows a calm "Connecting…" badge and the main area shows
          "Loading the presale…"; a red "Backend not connected" alert there would conflate
          normal startup with an error (and announce a false failure to screen readers). */}
      {!connected && !loading ? (
        <div className="banner" role="alert">
          <strong>Backend not connected.</strong>{" "}
          Could not reach the presale backend (the sync-node at <code>/sync</code> + operator at <code>/api</code>).
          Start the stack and this page reconnects automatically.
          {error ? <span className="banner__detail"> {error}</span> : null}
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

            {section === "explore" ? (
              <ExplorePresales globalState={state} refreshGlobal={refresh} selectAddress={exploreSelect} />
            ) : section === "mine" ? (
              <div className="col-narrow">
                <HoldingsPanel />
                <MyDeployedPresales onView={viewInExplore} />
                <DeployPresale state={state} refresh={refresh} />
              </div>
            ) : section === "faucet" ? (
              <div className="col-narrow">
                <Faucet />
              </div>
            ) : (
              <div className="col-narrow">
                <HowItWorks state={state} />
              </div>
            )}
          </>
        ) : (
          <p className="note" style={{ textAlign: "center", padding: "80px 0" }}>
            {connected || loading ? "Loading the presale…" : "Waiting for the backend…"}
          </p>
        )}
      </main>
    </div>
  );
}
