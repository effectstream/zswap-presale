import { useEffect, useMemo, useState } from "react";
import { usePresaleClient } from "../client/context";
import type { TrackedCampaign } from "../client/syncApi";
import { useBuyer, type UseBuyer } from "../hooks/useBuyer";
import type { HarnessState } from "../types";
import { OperatorTools } from "./BuyPanel";
import { Icon } from "./icons";
import { ChainDetails, WithdrawControl } from "./PresaleCard";
import { Advanced, Coin, fmt, Mono, Progress, shortHash, StatusBadge, tokenMeta } from "./primitives";

const POLL_MS = 5000;
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The single buyer-facing view: a multi-presale list (left) + one merged panel that
 * shows the selected presale's details *and* its prepurchase form together (right).
 *
 * The list is the union of every campaign the sync-node tracks (its STM boot contract
 * + POST-registered ones) and the harness's *active* contract from the live state —
 * so the operator's freshly-deployed sale always appears even before it's registered.
 * Buying a non-active contract needs chain mode (the harness only transacts its own).
 */
export function ExplorePresales({
  globalState,
  refreshGlobal,
}: {
  globalState: HarnessState | null;
  refreshGlobal: () => void;
}) {
  const client = usePresaleClient();
  const [campaigns, setCampaigns] = useState<TrackedCampaign[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [listErr, setListErr] = useState<string | null>(null);

  // Poll the registry so newly-deployed contracts (auto-tracked on deploy) appear.
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const tick = async () => {
      try {
        const cs = await client.listCampaigns(controller.signal);
        if (cancelled) return;
        setCampaigns(cs);
        setListErr(null);
      } catch (e) {
        if (!cancelled) setListErr(msg(e));
      }
    };
    void tick();
    const handle = setInterval(() => void tick(), POLL_MS);
    return () => {
      cancelled = true;
      controller.abort();
      clearInterval(handle);
    };
  }, [client]);

  const activeAddr = globalState?.contractAddress ?? null;

  // Merge the harness's active contract (live state) into the registry list, preferring
  // its fresher data; include it even when it isn't registered with the sync-node.
  const merged: TrackedCampaign[] = useMemo(() => {
    const list = campaigns.slice();
    if (activeAddr && globalState?.campaign) {
      const activeRow: TrackedCampaign = { ...globalState.campaign, contractAddress: activeAddr };
      const i = list.findIndex((c) => c.contractAddress === activeAddr);
      if (i >= 0) list[i] = activeRow;
      else list.unshift(activeRow);
    }
    return list;
  }, [campaigns, activeAddr, globalState]);

  // Default to the operator's active contract, then the first tracked one.
  const effectiveSelected = selected ?? activeAddr ?? merged[0]?.contractAddress ?? null;
  const selectedCampaign = useMemo(
    () => merged.find((c) => c.contractAddress === effectiveSelected) ?? null,
    [merged, effectiveSelected],
  );
  const isActive = !!selectedCampaign && selectedCampaign.contractAddress === activeAddr;

  // For the active contract reuse the full live state (offers/wallets drive the operator
  // tools); otherwise synthesize a minimal state around the registry row.
  const selectedState: HarnessState | null = useMemo(() => {
    if (!selectedCampaign) return null;
    if (isActive && globalState) return globalState;
    return {
      contractAddress: selectedCampaign.contractAddress,
      campaign: selectedCampaign,
      wallets: globalState?.wallets ?? [],
      offers: globalState?.offers ?? [],
      exchanges: [],
      cancels: [],
      withdrawals: [],
    };
  }, [selectedCampaign, isActive, globalState]);

  const buyer = useBuyer(selectedState, refreshGlobal, selectedCampaign?.contractAddress);

  return (
    <div className="explore">
      <aside className="explore__list">
        <div className="explore__listhead">
          <span className="zs-field-label">Presales</span>
          <span className="zs-num explore__count">{merged.length}</span>
        </div>
        {listErr ? <p className="note explore__err">Couldn’t load presales: {listErr}</p> : null}
        {merged.length === 0 && !listErr ? (
          <p className="note">No presales yet — deploy one from My Presales ▸ Deploy a presale.</p>
        ) : null}
        <ul className="explore__items">
          {merged.map((c) => (
            <PresaleRow
              key={c.contractAddress}
              campaign={c}
              active={c.contractAddress === effectiveSelected}
              isOperator={c.contractAddress === activeAddr}
              onSelect={() => setSelected(c.contractAddress)}
            />
          ))}
        </ul>
      </aside>

      <section className="explore__detail">
        {selectedCampaign ? (
          <PresaleDetail
            campaign={selectedCampaign}
            state={selectedState}
            buyer={buyer}
            refresh={refreshGlobal}
            isActive={isActive}
          />
        ) : (
          <p className="note" style={{ padding: "40px 0", textAlign: "center" }}>
            Select a presale to view its details.
          </p>
        )}
      </section>
    </div>
  );
}

// ── one row in the presale list ─────────────────────────────────────────────────
function PresaleRow({
  campaign,
  active,
  isOperator,
  onSelect,
}: {
  campaign: TrackedCampaign;
  active: boolean;
  isOperator: boolean;
  onSelect: () => void;
}) {
  const meta = tokenMeta(campaign);
  return (
    <li>
      <button type="button" className={`explore__item${active ? " is-active" : ""}`} onClick={onSelect}>
        <Coin meta={meta} size="sm" />
        <div className="explore__itemmain">
          <div className="explore__itemtop">
            <span className="explore__itemname">{meta.name}</span>
            <StatusBadge status={campaign.status} />
          </div>
          <div className="explore__itemsub">
            <Mono>{shortHash(campaign.contractAddress, 6, 4)}</Mono>
            {isOperator ? <span className="zs-pill zs-pill--muted explore__boot">active</span> : null}
          </div>
          <Progress value={campaign.tokensSold} max={campaign.targetTokens} unit={meta.ticker} />
        </div>
      </button>
    </li>
  );
}

// ── merged detail + prepurchase panel ──────────────────────────────────────────
function PresaleDetail({
  campaign,
  state,
  buyer,
  refresh,
  isActive,
}: {
  campaign: TrackedCampaign;
  state: HarnessState | null;
  buyer: UseBuyer;
  refresh: () => void;
  isActive: boolean;
}) {
  const meta = tokenMeta(campaign);
  const released = campaign.nightMode === 1;
  const target = campaign.targetTokens;
  const price = campaign.price;
  const sold = campaign.tokensSold;
  const remaining = Math.max(0, target - sold);
  const locked = campaign.status === 1;
  // Buyers self-serve their own exchange in the browser when the sale is gate-free
  // (threshold 0) or already past 90%. Pre-90% gated sales settle via the operator
  // batch (the intermediary holds the secret), so the buyer can't transact directly.
  const buyable = campaign.threshold90 === 0 || sold >= campaign.threshold90;

  const [qty, setQty] = useState("");
  const n = Math.floor(parseFloat(qty.replace(/,/g, "")) || 0);
  const cost = n * price;
  const tooMany = n > remaining;
  // Pre-90% gated sales are now actionable too: the buyer COMMITS a proved offer the
  // operator settles at the 90% batch (it can't self-serve, but it can post).
  const canAct = !locked && n > 0 && !tooMany && !buyer.busy;

  async function submit() {
    if (!canAct) return;
    await buyer.prepurchase(n);
    setQty("");
  }

  // [D] refund: a holder returns some/all of their TOKENX for NIGHT while the sale is open. It
  // POSTs a TOKENX-input cancel offer (makeIntent) the operator settles immediately via the
  // contract's refund circuit. Once the sale locks (status===1) refunds are disabled — the
  // banked NIGHT is frozen (the [E] lock).
  const [refundQty, setRefundQty] = useState("");
  const rn = Math.floor(parseFloat(refundQty.replace(/,/g, "")) || 0);
  const tooMuchRefund = rn > buyer.heldTokens;
  const canRefund = !locked && rn > 0 && !tooMuchRefund && !buyer.busy;
  async function submitRefund() {
    if (!canRefund) return;
    await buyer.refund(rn);
    setRefundQty("");
  }

  const buyLabel = locked
    ? "Sale locked"
    : !buyable
      ? "Commit to Purchase"
      : "Buy · shielded ZSwap";

  return (
    <section className="zs-card pcard">
      <div className="pcard__head">
        <Coin meta={meta} size="lg" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="pcard__name">
            {meta.name} <span style={{ color: "var(--ink-3)", fontWeight: 600 }}>· {meta.ticker}</span>
          </div>
          <span className="pcard__addr">
            <Mono title={campaign.contractAddress}>{shortHash(campaign.contractAddress, 10, 6)}</Mono>
          </span>
        </div>
        <StatusBadge status={campaign.status} />
      </div>

      <p className="pcard__desc">
        A fixed-price, shielded {meta.name} sale on Midnight. {fmt(price)} NIGHT per {meta.ticker};{" "}
        {released
          ? "banked NIGHT is owner-withdrawable once the sale locks (presale)."
          : "banked NIGHT stays locked in the contract forever (pump.fun)."}
      </p>

      <div className="statgrid">
        <Stat k="Token price" v={`${fmt(price)} NIGHT`} />
        <Stat k="Total supply" v={`${fmt(target)} ${meta.ticker}`} />
        <Stat k="Raised" v={`${fmt(campaign.nightReceived)} / ${fmt(target * price)} NIGHT`} />
        <Stat k="Mode" v={released ? "Presale" : "pump.fun"} />
      </div>

      <Progress
        value={sold}
        max={target}
        committed={buyer.globalCommittedTokens}
        marker={campaign.threshold90 > 0 ? campaign.threshold90 : undefined}
        markerLabel={`90% self-serve threshold (${fmt(campaign.threshold90)} ${meta.ticker})`}
        unit={meta.ticker}
      />

      {buyer.heldTokens > 0 || buyer.committedTokens > 0 ? (
        <div className={`holds${buyer.heldTokens > 0 ? "" : " holds--pending"}`}>
          <Icon.shield style={{ color: buyer.heldTokens > 0 ? "var(--accent)" : "var(--ink-3)", flex: "0 0 auto" }} />
          <span className="holds__txt">
            {buyer.heldTokens > 0 ? (
              <>You own <b className="zs-num" style={{ color: "var(--accent)" }}>{fmt(buyer.heldTokens)} {meta.ticker}</b></>
            ) : null}
            {buyer.heldTokens > 0 && buyer.committedTokens > 0 ? " · " : null}
            {buyer.committedTokens > 0 ? (
              <>committed <b className="zs-num">{fmt(buyer.committedTokens)} {meta.ticker}</b> (settling at 90%)</>
            ) : null}
          </span>
        </div>
      ) : null}

      {/* ── [D] refund — holders return TOKENX for NIGHT while the sale is open (Lace) ── */}
      {buyer.heldTokens > 0 && !locked ? (
        <div className="pcard__buy" style={{ marginTop: 10 }}>
          <div className="buy__top">
            <div className="zs-field-label">Refund {meta.ticker} → NIGHT</div>
            <button type="button" className="buy__max" onClick={() => setRefundQty(String(buyer.heldTokens))} title="Refund everything you hold">
              ALL · {fmt(buyer.heldTokens)}
            </button>
          </div>

          <div className="zs-field buy__row">
            <input
              className="zs-amount"
              value={refundQty}
              onChange={(e) => setRefundQty(e.target.value.replace(/[^0-9,]/g, ""))}
              placeholder="0"
              inputMode="numeric"
              aria-label="Refund quantity"
              style={{ color: refundQty ? "var(--ink)" : "var(--ink-4)" }}
            />
            <span className="buy__unit">
              <Coin meta={meta} size="sm" /> {meta.ticker}
            </span>
          </div>

          <div className="buy__meta">
            <span className="buy__cost">
              You get · <b className={`zs-num${tooMuchRefund ? " is-bad" : ""}`}>{fmt(rn * price)} NIGHT</b>
            </span>
          </div>

          {tooMuchRefund ? (
            <div className="buy__err">
              You only hold <b className="zs-num">{fmt(buyer.heldTokens)}</b> {meta.ticker}.
            </div>
          ) : null}

          <button
            type="button"
            className={`zs-btn zs-btn--block${canRefund ? " zs-btn--primary" : ""}`}
            style={{ marginTop: 12 }}
            onClick={() => void submitRefund()}
            disabled={!canRefund}
          >
            <Icon.shield /> {buyer.busy ? "Working…" : "Refund → NIGHT"}
          </button>

          <div className="buy__note">
            Returns your {meta.ticker} as a shielded ZSwap; the operator settles it immediately via the
            contract’s refund circuit and sends the NIGHT back to your wallet. Available until the sale locks.
          </div>
        </div>
      ) : null}

      {/* ── prepurchase (merged into the detail panel) ── */}
      <div className="pcard__buy">
        <div className="buy__top">
          <div className="zs-field-label">Buy tickets</div>
          <button type="button" className="buy__max" onClick={() => setQty(String(remaining))} title="Tickets still available">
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
          <div className="buy__err">
            Only <b className="zs-num">{fmt(remaining)}</b> tickets remain.
          </div>
        ) : null}

        <button
          type="button"
          className={`zs-btn zs-btn--block${canAct ? " zs-btn--primary" : ""}`}
          style={{ marginTop: 12 }}
          onClick={() => void submit()}
          disabled={!canAct}
        >
          <Icon.shield /> {buyer.busy ? "Working…" : buyLabel}
        </button>

        {buyer.error ? <div className="buy__err" style={{ textAlign: "center" }}>{buyer.error}</div> : null}
        {buyer.done && !buyer.error ? (
          <div className="action-status action-status--ok" style={{ display: "block", textAlign: "center", marginTop: 8 }}>
            {buyer.done}
          </div>
        ) : null}

        <div className="buy__note">
          {!buyable
            ? `Your funds aren't transferred until the sale reaches 90% of commitments. Your NIGHT→${meta.ticker} offer is built + proved in your browser and committed to the operator, then settles automatically at 90% (the operator holds the intermediary secret; you never do).`
            : `Your NIGHT→${meta.ticker} ZSwap is built, proved and submitted in your browser — it executes immediately.`}
        </div>
      </div>

      {/* Raw chain details for everyone; the owner withdrawal only for the active sale. */}
      <Advanced label="Sale settings" hint={isActive ? "operator" : "details"}>
        <ChainDetails state={state} />
        {isActive ? <WithdrawControl state={state} refresh={refresh} /> : null}
      </Advanced>

      {/* Operator simulation + the manual 90% batch — only meaningful for the active sale. */}
      {isActive ? <OperatorTools state={state} refresh={refresh} /> : null}
    </section>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div className="zs-tag statgrid__k">{k}</div>
      <div className="zs-num statgrid__v">{v}</div>
    </div>
  );
}
