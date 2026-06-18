import type { ReactNode } from "react";
import type { HarnessState } from "../types";
import { Icon } from "./icons";
import { tokenMeta } from "./primitives";

/**
 * The presale lifecycle, adapted from the ZSwap "How it works" page to this
 * contract's flow: prepurchase → batch settle at 90% → self-serve → lock.
 */
export function HowItWorks({ state }: { state: HarnessState | null }) {
  const { ticker } = tokenMeta(state?.campaign);
  const released = state?.campaign?.nightMode === 1;

  const phases: { h: string; p: ReactNode }[] = [
    {
      h: "Prepurchase with NIGHT",
      p: <>Commit NIGHT for shielded {ticker} tickets. Your NIGHT is held in a self-addressed ZSwap offer — nothing is revealed on-chain.</>,
    },
    {
      h: "The batch settles at 90%",
      p: <>An intermediary gathers committed offers and executes them in batches — one merged exchange per block. You receive your {ticker}; the NIGHT banks into the contract vault.</>,
    },
    {
      h: "Self-serve after 90%",
      p: <>Once 90% of the supply is sold, anyone can execute their own purchase immediately, without waiting for the batch.</>,
    },
    {
      h: released ? "Locks, then the owner withdraws" : "Locks — NIGHT stays forever",
      p: released
        ? <>When the full supply sells (N·P NIGHT), the sale locks and the owner can withdraw the vault. Until it locks, holders can refund {ticker} → NIGHT.</>
        : <>When the full supply sells the sale locks and the banked NIGHT is frozen in the contract forever (pump.fun). Holders can refund {ticker} → NIGHT until it locks.</>,
    },
  ];

  return (
    <section className="zs-card how">
      <div className="how__title">How the presale works</div>
      <p className="how__sub">A fixed-price, all-or-nothing shielded sale on Midnight. Four steps from commit to settle.</p>

      {phases.map((ph, i) => (
        <div className="phase" key={i}>
          <div className="phase__rail">
            <span className="phase__num">{i + 1}</span>
            {i < phases.length - 1 ? <span className="phase__line" /> : null}
          </div>
          <div className="phase__body">
            <div className="phase__h">{ph.h}</div>
            <p className="phase__p">{ph.p}</p>
          </div>
        </div>
      ))}

      <div className="how__safe">
        <Icon.shield style={{ color: "var(--accent)", flex: "0 0 auto" }} />
        <span>Your funds are committed as a shielded ZSwap. While the sale is open you can always refund your tickets for NIGHT.</span>
      </div>
    </section>
  );
}
