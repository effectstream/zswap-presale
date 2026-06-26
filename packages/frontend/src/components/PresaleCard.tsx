import { useState } from "react";
import { usePresaleClient } from "../client/context";
import { useAction } from "../hooks/useAction";
import type { UseBuyer } from "../hooks/useBuyer";
import type { HarnessState } from "../types";
import { Icon } from "./icons";
import { ActionStatus, Advanced, Coin, fmt, Mono, Progress, shortHash, StatusBadge, Tip, tokenMeta } from "./primitives";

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

  // Plain-language status line (replaces the dense mechanics blurb).
  const closed = campaign?.status === 1;
  const almostDone = campaign?.status === 0 && threshold90 > 0 && sold >= threshold90;
  const tagline = !campaign
    ? "No presale is deployed yet. Open Advanced below to configure and deploy one."
    : closed
      ? "This presale is closed."
      : almostDone
        ? "This presale is almost finished — grab the last available tokens!"
        : "This sale is in progress — commit today and get your tokens as soon as they mint!";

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
        <Stat k="Token price" v={`${fmt(price)} USDMx`} />
        <Stat k="Total supply" v={`${fmt(target)} ${meta.ticker}`} />
        <Stat k="Raised" v={`${fmt(raised)} / ${fmt(target * price)} USDMx`} />
        <Stat k="Mode" v={released ? "Unlocked" : "Locked"} />
      </div>

      <Progress
        value={sold}
        max={target}
        pending={buyer.committedTokens}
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

// ── see-data: raw chain details (opened in the "Sale settings" popup) ─────────
// Every field's label carries a visible hover tooltip (the <Tip> primitive); the
// contract address copies in full on click.
export function ChainDetails({ state, preview }: { state: HarnessState | null; preview?: boolean }) {
  const c = state?.campaign;
  if (!c) return null;
  const meta = tokenMeta(c);
  const released = c.nightMode === 1;
  const unlockAt = c.targetTokens * c.price; // N × P — the USDMx the vault holds once fully sold.
  // `preview` (the Deploy form) hides the on-chain address + the runtime counters that are
  // always 0/empty before deploy, leaving just the config the form actually sets.
  return (
    <div className="diag">
      {!preview && (
        <CopyRow
          label="Contract"
          hint="On-chain ZSwapPresale address. Click to copy the full address."
          value={state?.contractAddress ?? ""}
        />
      )}
      <DiagRow
        label="Initial price per token (P)"
        hint={`Fixed USDMx price for one ${meta.ticker}, set when the sale was deployed.`}
        val={`${fmt(c.price)} USDMx`}
      />
      <DiagRow
        label="Total tokens (N)"
        hint={`The full ${meta.ticker} supply this sale will ever issue.`}
        val={`${fmt(c.targetTokens)} ${meta.ticker}`}
      />
      <DiagRow
        label="90% threshold"
        hint={`Once ${fmt(c.threshold90)} ${meta.ticker} (90% of N) are sold, buyers self-serve their own ZSwap. Before that, offers are committed and settled together by the operator.`}
        val={`${fmt(c.threshold90)} ${meta.ticker}`}
      />
      <DiagRow
        label="Vault type"
        hint={
          released
            ? `Unlocked: the owner can withdraw the banked USDMx once the sale reaches 100% (the vault reaches N×P = ${fmt(unlockAt)} USDMx).`
            : "Locked: the banked USDMx can never leave the contract."
        }
        val={released ? `Unlocked after ${fmt(unlockAt)} USDMx` : "Permanently locked"}
      />
      {!preview && (
        <>
          <DiagRow
            label="Vault (USDMx)"
            hint="USDMx currently banked in the contract from settled ZSwaps."
            val={`${fmt(c.vaultValue)} USDMx`}
          />
          <DiagRow
            label="ZSwaps"
            hint="On-chain USDMx→token exchange settlements so far."
            val={fmt(c.exchangeCount)}
          />
          <DiagRow
            label="Tokens given"
            hint={`Total ${meta.ticker} handed to buyers across all ZSwaps.`}
            val={`${fmt(c.tokensSold)} ${meta.ticker}`}
          />
          <DiagRow
            label="USDMx taken"
            hint="Total USDMx taken from buyers across all ZSwaps."
            val={`${fmt(c.nightReceived)} USDMx`}
          />
          <DiagRow
            label="Cancels"
            hint={`Refunds: buyers who returned ${meta.ticker} for their USDMx back (only while the sale is open).`}
            val={fmt(c.cancelCount)}
          />
        </>
      )}
    </div>
  );
}

// One label→value row; the label carries a hover tooltip explaining the field.
function DiagRow({ label, hint, val }: { label: string; hint: string; val: string }) {
  return (
    <div className="diag__row">
      <Tip text={hint}>
        <span className="diag__label">{label}</span>
      </Tip>
      <span className="diag__val">{val}</span>
    </div>
  );
}

// The contract address row: shortened to fit, copies the full address on click.
function CopyRow({ label, hint, value }: { label: string; hint: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard unavailable (insecure context) — no-op */
    }
  };
  return (
    <div className="diag__row">
      <Tip text={hint}>
        <span className="diag__label">{label}</span>
      </Tip>
      <button
        type="button"
        className="diag__copy"
        onClick={() => void copy()}
        title={copied ? "Copied!" : `${value} — click to copy`}
      >
        <Mono>{shortHash(value, 8, 6)}</Mono>
        {copied ? <span className="diag__copied">Copied</span> : <Icon.copy className="diag__copyicon" />}
      </button>
    </div>
  );
}

// ── owner: withdraw the vault (presale mode, after lock) ──────────────────────
// Locked-mode vaults are permanently locked, so the owner action only exists for
// Unlocked (released) sales — the "Vault type" row above already states the lock semantics.
export function WithdrawControl({ state, refresh }: { state: HarnessState | null; refresh: () => void }) {
  const client = usePresaleClient();
  const withdraw = useAction(client.withdraw, refresh);
  const c = state?.campaign;
  const released = c?.nightMode === 1;
  if (!c || !released) return null;

  const locked = c.status === 1;
  const result = withdraw.result?.result;
  const unlockAt = c.targetTokens * c.price;

  return (
    <div className="form">
      <div className="form__title">Owner payout</div>
      <p className="note">
        Buyers pay in USDMx, which the contract holds in its vault. As the sale creator you can
        move that USDMx to your own wallet — but only after the sale sells out
        {locked ? "." : `, i.e. once the vault reaches ${fmt(unlockAt)} USDMx.`}
      </p>
      <div className="form__actions">
        <button
          type="button"
          className="zs-btn zs-btn--sm"
          onClick={() => void withdraw.run()}
          disabled={withdraw.pending || !locked}
          title={locked ? "Send the vault’s USDMx to your wallet" : `Locked until the vault reaches ${fmt(unlockAt)} USDMx`}
        >
          {locked ? `Withdraw ${fmt(c.vaultValue)} USDMx to my wallet` : "Withdraw to my wallet (after sell-out)"}
        </button>
        <ActionStatus pending={withdraw.pending} error={withdraw.error} ok={result ? `Withdrew ${fmt(result.totalNight)} USDMx` : null} />
      </div>
    </div>
  );
}
