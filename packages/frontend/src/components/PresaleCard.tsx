import { usePresaleClient } from "../client/context";
import { useAction } from "../hooks/useAction";
import type { UseBuyer } from "../hooks/useBuyer";
import type { HarnessState } from "../types";
import { Icon } from "./icons";
import { ActionStatus, Advanced, Coin, fmt, Mono, Progress, shortHash, StatusBadge, tokenMeta } from "./primitives";

/**
 * The presale's public face: token identity, headline stats, progress, and the
 * buyer's holdings summary. The raw contract details and the owner's vault
 * withdrawal are tucked into a
 * subtle contextual "Advanced" disclosure — hidden by default.
 */
export function PresaleCard({ state, refresh, buyer }: { state: HarnessState | null; refresh: () => void; buyer: UseBuyer }) {
  const campaign = state?.campaign;
  const meta = tokenMeta(campaign);
  const deployed = Boolean(state?.contractAddress);

  const price = campaign?.price ?? 0;
  const sold = campaign?.tokensSold ?? 0;
  const target = campaign?.targetTokens ?? 0;
  const threshold90 = campaign?.threshold90 ?? 0;
  const raised = campaign?.nightReceived ?? 0;
  const released = campaign?.nightMode === 1;

  const tagline = campaign
    ? `A fixed-price, shielded ${meta.name} sale on Midnight. ${fmt(price)} NIGHT per ${meta.ticker}; ` +
      (released
        ? "banked NIGHT is owner-withdrawable once the sale locks (presale)."
        : "banked NIGHT stays locked in the contract forever (pump.fun).")
    : "No presale is deployed yet. Open Advanced below to configure and deploy one.";

  return (
    <section className="zs-card pcard">
      <div className="pcard__head">
        <Coin meta={meta} size="lg" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="pcard__name">
            {meta.name} <span style={{ color: "var(--ink-3)", fontWeight: 600 }}>· {meta.ticker}</span>
          </div>
          {deployed ? (
            <span className="pcard__addr">
              <Mono title={state?.contractAddress ?? undefined}>{shortHash(state?.contractAddress, 10, 6)}</Mono>
            </span>
          ) : null}
        </div>
        {campaign ? <StatusBadge status={campaign.status} /> : <span className="zs-pill zs-pill--muted">not deployed</span>}
      </div>

      <p className="pcard__desc">{tagline}</p>

      <div className="statgrid">
        <Stat k="Token price" v={`${fmt(price)} NIGHT`} />
        <Stat k="Total supply" v={`${fmt(target)} ${meta.ticker}`} />
        <Stat k="Raised" v={`${fmt(raised)} / ${fmt(target * price)} NIGHT`} />
        <Stat k="Mode" v={released ? "Presale" : "pump.fun"} />
      </div>

      <Progress
        value={sold}
        max={target}
        marker={threshold90 > 0 ? threshold90 : undefined}
        markerLabel={`90% self-serve threshold (${fmt(threshold90)} ${meta.ticker})`}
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

      <Advanced label="Sale settings" hint="operator">
        <ChainDetails state={state} />
        <WithdrawControl state={state} refresh={refresh} />
      </Advanced>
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

// ── see-data: raw chain details ──────────────────────────────────────────────
export function ChainDetails({ state }: { state: HarnessState | null }) {
  const c = state?.campaign;
  if (!c) return null;
  return (
    <div className="diag">
      <div className="diag__row">
        <span className="diag__label">Contract</span>
        <Mono title={state?.contractAddress ?? undefined} >{shortHash(state?.contractAddress, 8, 6)}</Mono>
      </div>
      <div className="diag__row"><span className="diag__label">90% threshold</span><span className="diag__val">{fmt(c.threshold90)}</span></div>
      <div className="diag__row"><span className="diag__label">Vault (NIGHT)</span><span className="diag__val">{fmt(c.vaultValue)}</span></div>
      <div className="diag__row"><span className="diag__label">Exchanges · cancels</span><span className="diag__val">{c.exchangeCount} · {c.cancelCount}</span></div>
    </div>
  );
}

// ── owner: withdraw the vault (released mode, after lock) ─────────────────────
export function WithdrawControl({ state, refresh }: { state: HarnessState | null; refresh: () => void }) {
  const c = state?.campaign;
  const released = c?.nightMode === 1;
  const locked = c?.status === 1;
  const canWithdraw = Boolean(released && locked);
  const client = usePresaleClient();
  const withdraw = useAction(client.withdraw, refresh);
  const result = withdraw.result?.result;

  const reason = !c
    ? "No presale deployed yet."
    : !released
      ? "NIGHT is locked (pump.fun mode) — it can never be withdrawn."
      : !locked
        ? "The vault unlocks once the sale locks (reaches N·P NIGHT)."
        : null;

  return (
    <div className="form">
      <div className="form__title">Owner · withdraw vault</div>
      <div className="form__actions">
        <button
          type="button"
          className="zs-btn zs-btn--sm"
          onClick={() => void withdraw.run()}
          disabled={withdraw.pending || !canWithdraw}
          title={canWithdraw ? "Drain the vault to the owner" : reason ?? "Withdraw"}
        >
          Withdraw vault → owner
        </button>
        <ActionStatus pending={withdraw.pending} error={withdraw.error} ok={result ? `Withdrew ${fmt(result.totalNight)} NIGHT` : null} />
      </div>
      {reason ? <p className="note">{reason}</p> : null}
    </div>
  );
}
