import { useState } from "react";
import { usePresaleClient } from "../client/context";
import { useAction } from "../hooks/useAction";
import type { UseBuyer } from "../hooks/useBuyer";
import type { HarnessState, WalletsBatchBody } from "../types";
import { Icon } from "./icons";
import { ActionStatus, Advanced, Coin, fmt, tokenMeta } from "./primitives";

/**
 * The buyer's primary action: prepurchase tickets. A purchase mints+funds a buyer
 * wallet behind the scenes and builds its NIGHT→TOKENX offer (see useBuyer). The
 * operator's buyer simulation + the intermediary batch trigger ("Start 90% flow")
 * live in a contextual "Advanced" disclosure, hidden by default.
 */
export function BuyPanel({ state, refresh, buyer }: { state: HarnessState | null; refresh: () => void; buyer: UseBuyer }) {
  const campaign = state?.campaign;
  const meta = tokenMeta(campaign);
  const price = campaign?.price ?? 0;
  const sold = campaign?.tokensSold ?? 0;
  const target = campaign?.targetTokens ?? 0;
  const threshold90 = campaign?.threshold90 ?? 0;
  const remaining = Math.max(0, target - sold);
  const locked = campaign?.status === 1;
  const selfServe = threshold90 > 0 && sold >= threshold90;

  const [qty, setQty] = useState("");
  const n = Math.floor(parseFloat(qty.replace(/,/g, "")) || 0);
  const cost = n * price;
  const tooMany = n > remaining;
  const canBuy = Boolean(campaign) && !locked && n > 0 && !tooMany && !buyer.busy;

  async function submit() {
    if (!canBuy) return;
    await buyer.prepurchase(n);
    setQty("");
  }

  const buttonLabel = !campaign
    ? "No presale yet"
    : locked
      ? "Sale locked"
      : selfServe
        ? "Buy · shielded ZSwap"
        : "Prepurchase · shielded ZSwap";

  return (
    <section className="zs-card buy">
      <div className="buy__top">
        <div className="zs-field-label">{selfServe ? "Buy tickets" : "Prepurchase tickets"}</div>
        <button
          type="button"
          className="buy__max"
          onClick={() => setQty(String(remaining))}
          title="Capped by the tickets still available"
        >
          MAX · {fmt(remaining)}
        </button>
      </div>

      <div className="zs-field buy__row">
        <input
          className="zs-amount"
          value={qty}
          onChange={(e) => setQty(e.target.value.replace(/[^0-9,]/g, ""))}
          placeholder="0"
          inputMode="numeric"
          aria-label="Ticket quantity"
          style={{ color: qty ? "var(--ink)" : "var(--ink-4)" }}
        />
        <span className="buy__unit">
          <Coin meta={meta} size="sm" /> {meta.ticker}
        </span>
      </div>

      <div className="buy__meta">
        <span className="buy__cost">
          Cost · <b className={`zs-num${tooMany ? " is-bad" : ""}`}>{fmt(cost)} NIGHT</b>
        </span>
        <span className="zs-num" style={{ color: "var(--ink-3)" }}>
          {fmt(remaining)} of {fmt(target)} left
        </span>
      </div>

      {tooMany ? (
        <div className="buy__err">Only <b className="zs-num">{fmt(remaining)}</b> tickets remain.</div>
      ) : null}

      <button
        type="button"
        className={`zs-btn zs-btn--block${canBuy ? " zs-btn--primary" : ""}`}
        style={{ marginTop: 12 }}
        onClick={() => void submit()}
        disabled={!canBuy}
      >
        <Icon.shield /> {buyer.busy ? "Working…" : buttonLabel}
      </button>

      {buyer.error ? <div className="buy__err" style={{ textAlign: "center" }}>{buyer.error}</div> : null}
      {buyer.done && !buyer.error ? (
        <div className="action-status action-status--ok" style={{ display: "block", textAlign: "center", marginTop: 8 }}>{buyer.done}</div>
      ) : null}

      <div className="buy__note">
        {selfServe
          ? `Past 90% — your NIGHT→${meta.ticker} ZSwap executes immediately. NIGHT is committed as a shielded ZSwap.`
          : `Your NIGHT is committed as a shielded ZSwap and settles once the sale reaches 90%. If it never fills, it's refundable.`}
      </div>

      <OperatorTools state={state} refresh={refresh} />
    </section>
  );
}

// ── operator: seed simulated buyers, build offers, run the intermediary batch ─
export function OperatorTools({ state, refresh }: { state: HarnessState | null; refresh: () => void }) {
  const offers = state?.offers ?? [];
  const pending = offers.filter((o) => o.status === "pending" && o.kind === "exchange");
  const buyers = (state?.wallets ?? []).filter((w) => w.role === "buyer");
  const meta = tokenMeta(state?.campaign);

  const [count, setCount] = useState(8);
  const [minT, setMinT] = useState(1);
  const [maxT, setMaxT] = useState(20);

  const client = usePresaleClient();
  const batch = useAction(
    (body: WalletsBatchBody) => {
      if (!client.walletsBatch) throw new Error("seeding simulated buyers is a harness-only action");
      return client.walletsBatch(body);
    },
    refresh,
  );
  const buildAll = useAction(() => client.buildOffers(), refresh);
  const exchangeAll = useAction(() => client.exchange(), refresh);
  const resultBatches = exchangeAll.result?.batches ?? [];

  return (
    <Advanced label="Operator tools" hint="simulate · batch">
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void batch.run({ count, minTickets: minT, maxTickets: maxT });
        }}
      >
        <div className="form__title">Seed simulated buyers</div>
        <div className="form__row">
          <label>
            Count
            <input type="number" min={1} value={count} onChange={(e) => setCount(+e.target.value)} />
          </label>
          <label>
            Min tokens
            <input type="number" min={1} value={minT} onChange={(e) => setMinT(+e.target.value)} />
          </label>
          <label>
            Max tokens
            <input type="number" min={1} value={maxT} onChange={(e) => setMaxT(+e.target.value)} />
          </label>
        </div>
        <div className="form__actions">
          <button type="submit" className="zs-btn zs-btn--sm" disabled={batch.pending}>
            Create {count} buyer{count === 1 ? "" : "s"}
          </button>
          <ActionStatus pending={batch.pending} error={batch.error} ok={batch.result ? `Created ${batch.result.wallets.length}` : null} />
        </div>
      </form>

      <div className="form">
        <div className="form__title">Build offers &amp; run the batch</div>
        <div className="form__actions">
          <button type="button" className="zs-btn zs-btn--sm" onClick={() => void buildAll.run()} disabled={buildAll.pending || buyers.length === 0}>
            Build offers (all buyers)
          </button>
          <ActionStatus pending={buildAll.pending} error={buildAll.error} ok={buildAll.result ? `Built ${buildAll.result.offers.length}` : null} />
        </div>
        <div className="form__actions">
          <button
            type="button"
            className="zs-btn zs-btn--primary zs-btn--sm"
            onClick={() => void exchangeAll.run()}
            disabled={exchangeAll.pending || pending.length === 0}
            title={pending.length === 0 ? "No pending offers to execute" : `Execute ${pending.length} pending offer(s)`}
          >
            Start 90% flow
          </button>
          <span className="zs-pill zs-pill--muted">{pending.length} pending</span>
          <ActionStatus
            pending={exchangeAll.pending}
            error={exchangeAll.error}
            ok={resultBatches.length ? `Exchanged in ${resultBatches.length} block${resultBatches.length === 1 ? "" : "s"}` : null}
          />
        </div>
        <p className="note">
          The intermediary executes pending NIGHT→{meta.ticker} offers in ≤16-buyer batches (one block each); the balancing
          batcher pays DUST + submits. Buyers self-serve automatically once 90% is sold.
        </p>
      </div>
    </Advanced>
  );
}
