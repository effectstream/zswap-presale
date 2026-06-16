import { useEffect, useMemo, useState } from "react";
import { usePresaleClient } from "../client/context";
import type { TrackedCampaign } from "../client/syncApi";
import { useBuyer } from "../hooks/useBuyer";
import type { HarnessState } from "../types";
import { Icon } from "./icons";
import { Coin, fmt, Mono, Progress, shortHash, StatusBadge, tokenMeta } from "./primitives";

const POLL_MS = 5000;
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The multi-presale "Explore" view. Lists every campaign the sync-node tracks (its
 * STM boot contract + any POST-registered ones), lets a user register a new one by
 * address, and renders the selected campaign with a buy box that targets *that*
 * contract. Buyer purchases of a non-boot contract need chain mode (the harness only
 * knows its own current contract).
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
        setSelected((prev) => prev ?? cs[0]?.contractAddress ?? null);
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

  const selectedCampaign = useMemo(
    () => campaigns.find((c) => c.contractAddress === selected) ?? null,
    [campaigns, selected],
  );

  // Synthesize a state for the selected campaign so the buyer hook + detail card read
  // it (holdings come from the global poll — wallet ids are shared across contracts).
  const selectedState: HarnessState | null = useMemo(
    () =>
      selectedCampaign
        ? {
            contractAddress: selectedCampaign.contractAddress,
            campaign: selectedCampaign,
            wallets: globalState?.wallets ?? [],
            offers: globalState?.offers ?? [],
            exchanges: [],
            cancels: [],
            withdrawals: [],
          }
        : null,
    [selectedCampaign, globalState],
  );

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
          <span className="zs-num explore__count">{campaigns.length}</span>
        </div>
        {listErr ? <p className="note explore__err">Couldn’t load presales: {listErr}</p> : null}
        {campaigns.length === 0 && !listErr ? (
          <p className="note">No presales tracked yet — paste a contract address above.</p>
        ) : null}
        <ul className="explore__items">
          {campaigns.map((c) => (
            <PresaleRow
              key={c.contractAddress}
              campaign={c}
              active={c.contractAddress === selected}
              isOperator={c.contractAddress === globalState?.contractAddress}
              onSelect={() => setSelected(c.contractAddress)}
            />
          ))}
        </ul>
      </aside>

      <section className="explore__detail">
        {selectedCampaign ? (
          <PresaleDetail
            campaign={selectedCampaign}
            buyer={buyer}
            mode={client.mode}
            isCurrent={selectedCampaign.contractAddress === globalState?.contractAddress}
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

// ── selected-presale detail + buy box ──────────────────────────────────────────
function PresaleDetail({
  campaign,
  buyer,
  mode,
  isCurrent,
}: {
  campaign: TrackedCampaign;
  buyer: ReturnType<typeof useBuyer>;
  mode: "harness" | "chain";
  isCurrent: boolean;
}) {
  const meta = tokenMeta(campaign);
  const released = campaign.nightMode === 1;
  const raised = campaign.nightReceived;
  const target = campaign.targetTokens;
  const price = campaign.price;

  return (
    <div className="grid2">
      <div className="col">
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
            <Stat k="Raised" v={`${fmt(raised)} / ${fmt(target * price)} NIGHT`} />
            <Stat k="Mode" v={released ? "Presale" : "pump.fun"} />
          </div>

          <Progress
            value={campaign.tokensSold}
            max={target}
            marker={campaign.threshold90 > 0 ? campaign.threshold90 : undefined}
            markerLabel={`90% self-serve threshold (${fmt(campaign.threshold90)} ${meta.ticker})`}
            unit={meta.ticker}
          />

          <div className="diag" style={{ marginTop: 14 }}>
            <div className="diag__row">
              <span className="diag__label">Vault (NIGHT)</span>
              <span className="diag__val">{fmt(campaign.vaultValue)}</span>
            </div>
            <div className="diag__row">
              <span className="diag__label">Exchanges · cancels</span>
              <span className="diag__val">
                {campaign.exchangeCount} · {campaign.cancelCount}
              </span>
            </div>
          </div>
        </section>
      </div>

      <div className="col col--buy">
        <BuyBox campaign={campaign} buyer={buyer} mode={mode} isCurrent={isCurrent} />
      </div>
    </div>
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

// A slim buy box (the operator simulation/batch tools from BuyPanel are intentionally
// omitted here — they target the harness's own contract, not an arbitrary tracked one).
function BuyBox({
  campaign,
  buyer,
  mode,
  isCurrent,
}: {
  campaign: TrackedCampaign;
  buyer: ReturnType<typeof useBuyer>;
  mode: "harness" | "chain";
  isCurrent: boolean;
}) {
  const meta = tokenMeta(campaign);
  const sold = campaign.tokensSold;
  const target = campaign.targetTokens;
  const remaining = Math.max(0, target - sold);
  const locked = campaign.status === 1;
  const selfServe = campaign.threshold90 > 0 && sold >= campaign.threshold90;

  // Harness mode can only transact its OWN current contract; chain mode buys any.
  const buyable = mode === "chain" || isCurrent;

  const [qty, setQty] = useState("");
  const n = Math.floor(parseFloat(qty.replace(/,/g, "")) || 0);
  const cost = n * campaign.price;
  const tooMany = n > remaining;
  const canBuy = buyable && !locked && n > 0 && !tooMany && !buyer.busy;

  async function submit() {
    if (!canBuy) return;
    await buyer.prepurchase(n);
    setQty("");
  }

  const label = locked
    ? "Sale locked"
    : !buyable
      ? "Chain mode only"
      : selfServe
        ? "Buy · shielded ZSwap"
        : "Prepurchase · shielded ZSwap";

  return (
    <section className="zs-card buy">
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
        <Icon.shield /> {buyer.busy ? "Working…" : label}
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
    </section>
  );
}
