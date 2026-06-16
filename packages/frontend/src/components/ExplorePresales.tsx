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
  const [nonce, setNonce] = useState(0);
  const reload = () => setNonce((n) => n + 1);

  // Poll the registry so newly-tracked contracts (and their live progress) appear.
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
  }, [client, nonce]);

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
        <TrackForm
          onTracked={(c) => {
            setSelected(c.contractAddress);
            reload();
          }}
        />
        <div className="explore__listhead">
          <span className="zs-field-label">Presales</span>
          <span className="zs-num explore__count">{merged.length}</span>
        </div>
        {listErr ? <p className="note explore__err">Couldn’t load presales: {listErr}</p> : null}
        {merged.length === 0 && !listErr ? (
          <p className="note">No presales tracked yet — paste a contract address above.</p>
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
            mode={client.mode}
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

// ── track-a-presale form ──────────────────────────────────────────────────────
function TrackForm({ onTracked }: { onTracked: (c: TrackedCampaign) => void }) {
  const client = usePresaleClient();
  const [addr, setAddr] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const a = addr.trim();
    if (!a || busy) return;
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      const c = await client.trackContract(a);
      setAddr("");
      setOk(`Tracking ${c.tokenName || shortHash(c.contractAddress)}`);
      onTracked(c);
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="explore__track" onSubmit={submit}>
      <label className="zs-field-label" htmlFor="track-addr">
        Track a presale
      </label>
      <div className="explore__trackrow">
        <input
          id="track-addr"
          className="zs-input"
          value={addr}
          onChange={(e) => {
            setAddr(e.target.value.trim());
            setErr(null);
            setOk(null);
          }}
          placeholder="Paste a contract address"
          spellCheck={false}
          autoComplete="off"
        />
        <button type="submit" className="zs-btn zs-btn--sm" disabled={!addr.trim() || busy}>
          {busy ? "Checking…" : "Track"}
        </button>
      </div>
      {err ? <div className="buy__err">{err}</div> : null}
      {ok && !err ? <div className="action-status action-status--ok">{ok}</div> : null}
    </form>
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
  mode,
  isActive,
}: {
  campaign: TrackedCampaign;
  state: HarnessState | null;
  buyer: UseBuyer;
  refresh: () => void;
  mode: "harness" | "chain";
  isActive: boolean;
}) {
  const meta = tokenMeta(campaign);
  const released = campaign.nightMode === 1;
  const target = campaign.targetTokens;
  const price = campaign.price;
  const sold = campaign.tokensSold;
  const remaining = Math.max(0, target - sold);
  const locked = campaign.status === 1;
  const selfServe = campaign.threshold90 > 0 && sold >= campaign.threshold90;
  // Harness mode can only transact its OWN active contract; chain mode buys any.
  const buyable = mode === "chain" || isActive;

  const [qty, setQty] = useState("");
  const n = Math.floor(parseFloat(qty.replace(/,/g, "")) || 0);
  const cost = n * price;
  const tooMany = n > remaining;
  const canBuy = buyable && !locked && n > 0 && !tooMany && !buyer.busy;

  async function submit() {
    if (!canBuy) return;
    await buyer.prepurchase(n);
    setQty("");
  }

  const buyLabel = locked
    ? "Sale locked"
    : !buyable
      ? "Chain mode only"
      : selfServe
        ? "Buy · shielded ZSwap"
        : "Prepurchase · shielded ZSwap";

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

      {/* ── prepurchase (merged into the detail panel) ── */}
      <div className="pcard__buy">
        <div className="buy__top">
          <div className="zs-field-label">{selfServe ? "Buy tickets" : "Prepurchase tickets"}</div>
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
          className={`zs-btn zs-btn--block${canBuy ? " zs-btn--primary" : ""}`}
          style={{ marginTop: 12 }}
          onClick={() => void submit()}
          disabled={!canBuy}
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
            ? `Buying a tracked presale runs the exchange in your browser — switch the app to chain mode (VITE_PRESALE_MODE=chain) to purchase this one.`
            : selfServe
              ? `Past 90% — your NIGHT→${meta.ticker} ZSwap executes immediately.`
              : `Your NIGHT is committed as a shielded ZSwap and settles once the sale reaches 90%. If it never fills, it's refundable.`}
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
