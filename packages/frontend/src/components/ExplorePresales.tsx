import { useEffect, useMemo, useState } from "react";
import { usePresaleClient } from "../client/context";
import { useWallet } from "../client/WalletContext";
import type { TrackedCampaign } from "../client/syncApi";
import { useBuyer, type UseBuyer } from "../hooks/useBuyer";
import type { HarnessState } from "../types";
import { Icon } from "./icons";
import { ChainDetails, WithdrawControl } from "./PresaleCard";
import { Coin, fmt, Modal, Mono, Progress, shortHash, StatusBadge, Tip, tokenMeta } from "./primitives";

const POLL_MS = 60_000; // refetch campaigns once a minute (light on the node/indexer)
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
  selectAddress,
}: {
  globalState: HarnessState | null;
  refreshGlobal: () => void;
  /** When set (e.g. "View" from My Presales), select this presale's detail. */
  selectAddress?: string | null;
}) {
  const client = usePresaleClient();
  const [campaigns, setCampaigns] = useState<TrackedCampaign[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [listErr, setListErr] = useState<string | null>(null);

  // Honor an external selection request (cross-tab "View" link).
  useEffect(() => {
    if (selectAddress) setSelected(selectAddress);
  }, [selectAddress]);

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
  // 100% raised: the full supply has sold (all USDMx is in). Stamp the card SOLD-OUT and
  // drop the commit form — there's nothing left to buy.
  const soldOut = target > 0 && sold >= target;
  // Buyers self-serve their own exchange in the browser when the sale is gate-free
  // (threshold 0) or already past 90%. Pre-90% gated sales settle via the operator
  // batch (the intermediary holds the secret), so the buyer can't transact directly.
  const buyable = campaign.threshold90 === 0 || sold >= campaign.threshold90;

  const [qty, setQty] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const wallet = useWallet();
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

  // The primary CTA stays active. With no wallet connected, clicking opens the wallet
  // connect menu (the buyer connects first); once connected it builds + submits the
  // commit/buy. We only block re-entry while a submit is already in flight.
  function onCommit() {
    if (wallet.status !== "connected") {
      wallet.setConnectPromptOpen(true);
      return;
    }
    void submit();
  }

  const buttonContent = buyer.busy ? (
    <>
      <Icon.shield /> Working…
    </>
  ) : locked ? (
    <>
      <Icon.shield /> Sale locked
    </>
  ) : buyable ? (
    <>
      <Icon.shield /> Buy · shielded ZSwap
    </>
  ) : (
    <span className="commitbtn">
      <span className="commitbtn__main">
        <Icon.shield /> Commit
      </span>
      <span className="commitbtn__sub">Your funds will not be locked now</span>
    </span>
  );

  return (
    <section className={`zs-card pcard${soldOut ? " pcard--soldout" : ""}`}>
      {soldOut ? <div className="soldout-ribbon">Sold-out</div> : null}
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
        {/* The SOLD-OUT ribbon occupies the top-right corner and already conveys the locked
            state, so drop the (now redundant) status badge to avoid overlapping it. */}
        {soldOut ? null : <StatusBadge status={campaign.status} />}
      </div>

      <p className="pcard__desc">
        {soldOut || campaign.status === 1
          ? "This presale is closed."
          : campaign.threshold90 > 0 && sold >= campaign.threshold90
            ? "This presale is almost finished — grab the last available tokens!"
            : "This sale is in progress — commit today and get your tokens as soon as they mint!"}
      </p>

      <div className="statgrid">
        <Stat k="Token price" v={`${fmt(price)} USDMx`} />
        <Stat k="Total supply" v={`${fmt(target)} ${meta.ticker}`} />
        <Stat k="Raised" v={`${fmt(campaign.nightReceived)} / ${fmt(target * price)} USDMx`} />
        <Stat
          k="Mode"
          v={released ? "Unlocked" : "Locked"}
          hint={
            released
              ? "Unlocked: the owner can withdraw the raised USDMx once the sale reaches 100%."
              : "Locked: the raised USDMx stays in the contract forever — it can never be withdrawn."
          }
        />
      </div>

      <Progress
        value={sold}
        max={target}
        pending={buyer.committedTokens}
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
      {soldOut ? (
        <div className="soldout-note">
          This presale is <b>sold out</b> — all {fmt(target)} {meta.ticker} have been sold
          ({fmt(target * price)} USDMx raised).
        </div>
      ) : (
      <div className="pcard__buy">
        <div className="buy__top">
          <div className="zs-field-label">Commit</div>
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
            Cost · <b className={`zs-num${tooMany ? " is-bad" : ""}`}>{fmt(cost)} USDMx</b>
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
          className="zs-btn zs-btn--block zs-btn--primary"
          style={{ marginTop: 12 }}
          onClick={onCommit}
          disabled={buyer.busy}
        >
          {buttonContent}
        </button>

        {buyer.error ? <div className="buy__err" style={{ textAlign: "center" }}>{buyer.error}</div> : null}
        {buyer.done && !buyer.error ? (
          <div className="action-status action-status--ok" style={{ display: "block", textAlign: "center", marginTop: 8 }}>
            {buyer.done}
          </div>
        ) : null}

        <div className="buy__note">
          {!buyable
            ? `Pre-90%: your USDMx→${meta.ticker} offer is built + proved in your browser and committed to the operator — it settles automatically once the sale reaches 90% (the operator holds the intermediary secret; you never do).`
            : `Your USDMx→${meta.ticker} ZSwap is built, proved and submitted in your browser — it executes immediately.`}
        </div>
      </div>
      )}

      {/* Raw chain details + (for the active sale) the owner withdrawal, opened on demand
          in a popup so they overlay the page as "details" instead of expanding the card. */}
      <div className="adv">
        <button type="button" className="adv__summary" onClick={() => setSettingsOpen(true)}>
          <Icon.sliders className="adv__chev" />
          Sale settings
          <span className="adv__hint">details</span>
        </button>
      </div>
      <Modal open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Sale settings">
        <ChainDetails state={state} />
        {isActive ? <WithdrawControl state={state} refresh={refresh} /> : null}
      </Modal>
    </section>
  );
}

function Stat({ k, v, hint }: { k: string; v: string; hint?: string }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div className="zs-tag statgrid__k">{hint ? <Tip text={hint}>{k}</Tip> : k}</div>
      <div className="zs-num statgrid__v">{v}</div>
    </div>
  );
}
