import { useState } from "react";
import { usePresaleClient } from "../client/context";
import { useAction } from "../hooks/useAction";
import type { UseBuyer } from "../hooks/useBuyer";
import type { HarnessState } from "../types";
import { ActionStatus, Advanced, fmt, Mono, shortHash, tokenMeta } from "./primitives";

/**
 * "Your tickets" — the buyer's own settled holdings + committed (pending) offers,
 * with a refund (TOKENX → NIGHT) while the sale is open. The operator's all-holders
 * cancel view lives in a contextual "Advanced" disclosure.
 */
export function HoldingsPanel({ state, refresh, buyer }: { state: HarnessState | null; refresh: () => void; buyer: UseBuyer }) {
  const campaign = state?.campaign;
  const meta = tokenMeta(campaign);
  const open = campaign?.status === 0;
  const nothing = buyer.heldTokens <= 0 && buyer.committedTokens <= 0;

  return (
    <section className="zs-card pcard">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
        <span className="zs-tag">Your tickets</span>
        {buyer.heldTokens > 0 ? <span className="zs-pill">{fmt(buyer.heldTokens)} {meta.ticker}</span> : null}
      </div>

      {nothing ? (
        <p className="note">You haven't bought any tickets yet. Use the buy panel to prepurchase.</p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {buyer.heldTokens > 0 ? (
            <div className="ss__row">
              <span className="ss__who">You own <b className="zs-num" style={{ color: "var(--accent)" }}>{fmt(buyer.heldTokens)} {meta.ticker}</b></span>
              <button
                type="button"
                className="zs-btn zs-btn--sm"
                onClick={() => void buyer.cancelAll()}
                disabled={buyer.busy || !open}
                title={open ? `Return your ${meta.ticker} for a NIGHT refund` : "Sale is locked — refunds are closed"}
              >
                {buyer.busy ? "Refunding…" : "Refund → NIGHT"}
              </button>
            </div>
          ) : null}

          {buyer.committedTokens > 0 ? (
            <p className="note">
              Committed <strong className="zs-num">{fmt(buyer.committedTokens)} {meta.ticker}</strong>{" "}
              ({fmt(buyer.committedNight)} NIGHT) — settles when the sale reaches 90%.
            </p>
          ) : null}

          {!open ? <p className="note">The sale is <strong>locked</strong>; refunds are only available while it's open.</p> : null}
          {buyer.done && !buyer.error ? <div className="action-status action-status--ok">{buyer.done}</div> : null}
          {buyer.error ? <div className="action-status action-status--error">{buyer.error}</div> : null}
        </div>
      )}

      <AllHolders state={state} refresh={refresh} />
    </section>
  );
}

// ── operator: every holder's refund (independent of "you") ───────────────────
function AllHolders({ state, refresh }: { state: HarnessState | null; refresh: () => void }) {
  const meta = tokenMeta(state?.campaign);
  const open = state?.campaign?.status === 0;
  const holders = (state?.wallets ?? []).filter((w) => w.role === "buyer" && w.tokens > 0);

  const client = usePresaleClient();
  const cancelAll = useAction(() => client.cancel(), refresh);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [err, setErr] = useState<{ id: string; msg: string } | null>(null);

  async function cancelOne(id: string) {
    setBusyId(id);
    setErr(null);
    try {
      await client.cancel([id]);
      refresh();
    } catch (e) {
      setErr({ id, msg: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Advanced label="All holders" hint={`${holders.length} with ${meta.ticker}`}>
      <div className="form__actions">
        <button type="button" className="zs-btn zs-btn--sm" onClick={() => void cancelAll.run()} disabled={cancelAll.pending || !open || holders.length === 0}>
          Cancel all holders
        </button>
        <ActionStatus
          pending={cancelAll.pending}
          error={cancelAll.error}
          ok={cancelAll.result?.batches.length ? `Cancelled in ${cancelAll.result.batches.length} block(s)` : null}
        />
      </div>
      {holders.length === 0 ? (
        <p className="note">No holders currently hold {meta.ticker}.</p>
      ) : (
        <div className="ss">
          {holders.map((w) => (
            <div key={w.id} className="ss__row">
              <span className="ss__who">
                {w.label} <Mono title={w.shieldedAddress}>{shortHash(w.shieldedAddress, 6, 4)}</Mono>
              </span>
              <span className="ss__amt">{fmt(w.tokens)} {meta.ticker}</span>
              <button type="button" className="zs-btn zs-btn--sm" onClick={() => void cancelOne(w.id)} disabled={busyId !== null || !open}>
                {busyId === w.id ? "Cancelling…" : "Cancel"}
              </button>
              {err?.id === w.id ? <span className="action-status action-status--error">{err.msg}</span> : null}
            </div>
          ))}
        </div>
      )}
    </Advanced>
  );
}
