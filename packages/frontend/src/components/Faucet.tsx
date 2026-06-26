import { useState, type CSSProperties } from "react";
import { useWallet } from "../client/WalletContext";
import { useReportBusy } from "../client/busyStore";
import * as swap from "../client/tokenswapClient";
import { approveOrThrow } from "../client/walletPrompt";
import { Icon } from "./icons";
import { Mono, shortHash } from "./primitives";

type SwapOp = "mintShielded" | "mintUnshielded" | "deposit" | "claim" | "unshield";

// Per-op metadata. `fee` drives the badge: "free" = the backend balancer pays the gas
// (DUST) fee; "dust" = the op self-submits and needs DUST (the operator provisions it).
// Directions match the contract: deposit→claim is UNSHIELDED→SHIELDED (receiveUnshielded
// then mintShielded); unshield is SHIELDED→UNSHIELDED (receiveShielded then mintUnshielded).
const ACTIONS: Record<SwapOp, { label: string; desc: string; fee: "free" | "dust" }> = {
  mintShielded: { label: "Mint Shielded USDMx", desc: "Create 1,000 private USDMx (a ZSwap coin only you can see) in your wallet.", fee: "free" },
  mintUnshielded: { label: "Mint Unshielded USDMx", desc: "Create 1,000 public USDMx (an on-chain UTXO anyone can see) in your wallet.", fee: "free" },
  deposit: { label: "① Deposit", desc: "Lock 1,000 of your public USDMx in the contract under a secret. Needs public USDMx first (Mint Unshielded USDMx).", fee: "dust" },
  claim: { label: "② Claim", desc: "Reveal that secret to receive the 1,000 back as private USDMx.", fee: "free" },
  unshield: { label: "Unshield", desc: "Spend a private USDMx coin to receive 1,000 public (UTXO) USDMx.", fee: "free" },
};

// Fixed swap amount (base units) — not user-editable in the faucet UI.
const SWAP_AMOUNT = 1000n;

// Bordered container that visually groups a swap direction (heading + its step buttons).
const GROUP_BOX: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: 12,
  border: "1px solid var(--line)",
  borderRadius: 14,
};

/** Per-op fee hint: "Free" (balancer pays gas) or "Needs DUST" (self-submit). Intentionally
    understated — a muted hint, not a loud pill — so the ACTION stays the focus. Hover explains. */
function FeeBadge({ fee }: { fee: "free" | "dust" }) {
  return (
    <span
      title={
        fee === "free"
          ? "Free — the backend (balancer) pays the gas (DUST) fee for you."
          : "Needs DUST — this step self-submits to the node; the operator provisions your wallet's DUST for it."
      }
      style={{ fontSize: 11, fontWeight: 500, color: "var(--ink-3)", whiteSpace: "nowrap" }}
    >
      {fee === "free" ? "Free" : "Needs DUST"}
    </span>
  );
}

/**
 * USDMx swap faucet — its OWN card, shown on undeployed/preview/preprod (not mainnet).
 * The connected wallet builds + proves each tx; the balancer pays DUST (except the shield
 * deposit, which self-submits). Shielding is a 2-step escrow: deposit (unshielded in, under
 * a secret) → claim (reveal secret, shielded out). The secret is held here for the claim.
 * Every op uses a fixed SWAP_AMOUNT. While an op is in flight the whole action list is
 * blocked (dimmed + non-interactive) so no second op can start mid-flight.
 */
function TokenSwapFaucet({ connected }: { connected: boolean }) {
  const { setConnectPromptOpen } = useWallet();
  const [busy, setBusy] = useState<SwapOp | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null); // from a deposit, for the claim

  async function doOp(op: SwapOp) {
    // Options are shown even without a wallet; clicking one prompts a connect instead.
    if (!connected) {
      setErr(null);
      setMsg("Connect a wallet to continue — use the wallet menu (top-right).");
      setConnectPromptOpen(true);
      return;
    }
    setBusy(op);
    setErr(null);
    setMsg(null);
    try {
      // Wallet-style approval before the faucet op signs/submits.
      await approveOrThrow(
        {
          kind: "sign",
          title: ACTIONS[op].label,
          subtitle: "USDMx faucet",
          rows: [{ label: "Amount", value: `${SWAP_AMOUNT.toLocaleString()} USDMx` }],
          approveLabel: "Approve",
        },
        ACTIONS[op].label,
      );
      if (op === "claim") {
        if (!secret) throw new Error("deposit first — no escrow secret to claim");
        setMsg("claim: building + proving, submitting via balancer…");
        const res = await swap.claimShield(secret);
        setSecret(null);
        setMsg(`claim ✓ — minted escrowed shielded USDMx · tx ${shortHash(res.txHash, 10, 6)}`);
        return;
      }
      if (op === "deposit") {
        // The deposit SELF-SUBMITS (the balancer can't sign its unshielded spend); the wallet
        // pays its own DUST, which the operator provisions first — slow on the first deposit.
        setMsg("deposit: provisioning DUST + self-submitting (first deposit takes a minute)…");
        const res = await swap.depositForShield(SWAP_AMOUNT);
        setSecret(res.secret);
        setMsg(`deposit ✓ — escrowed under a secret · tx ${shortHash(res.txHash, 10, 6)}. Now click “② Claim”.`);
        return;
      }
      setMsg(`${op}: building + proving in your wallet, submitting via balancer…`);
      const fn =
        op === "mintShielded" ? swap.mintShielded
        : op === "mintUnshielded" ? swap.mintUnshielded
        : swap.unshield;
      const res = await fn(SWAP_AMOUNT);
      setMsg(`${op} ✓ — tx ${shortHash(res.txHash, 10, 6)}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setMsg(null);
    } finally {
      setBusy(null);
    }
  }

  const loading = busy !== null;
  // Block the page (via <BusyOverlay>) while a faucet op is in flight.
  useReportBusy(loading);

  const renderOp = (op: SwapOp) => {
    const a = ACTIONS[op];
    return (
      <button
        key={op}
        type="button"
        className="zs-btn zs-btn--sm"
        onClick={() => void doOp(op)}
        // Claim is only meaningful after a deposit — but ONLY gate it once connected, so an
        // unconnected user can still click any option to trigger the connect prompt.
        disabled={loading || (connected && op === "claim" && !secret)}
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-start",
          gap: 4,
          height: "auto",
          padding: "12px 20px",
          textAlign: "left",
          whiteSpace: "normal",
        }}
      >
        <span style={{ display: "flex", alignItems: "baseline", gap: 10, width: "100%" }}>
          {/* The action is the hero — larger + bold; the fee is a quiet hint to its right. */}
          <span style={{ fontSize: 15, fontWeight: 600 }}>{busy === op ? "Working…" : a.label}</span>
          <span style={{ marginLeft: "auto" }}>
            <FeeBadge fee={a.fee} />
          </span>
        </span>
        <span style={{ fontSize: 12, lineHeight: 1.35, opacity: 0.72, fontWeight: 400 }}>{a.desc}</span>
      </button>
    );
  };

  return (
    <section className="zs-card pcard">
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <Icon.spark style={{ color: "var(--accent)" }} />
        <span className="pcard__name" style={{ fontSize: 17 }}>USDMx swap</span>
      </div>
      <p className="pcard__desc" style={{ margin: "6px 0 14px" }}>
        Mint <b>shielded</b> (private) or <b>unshielded</b> (public) USDMx, and swap between
        them. Your wallet builds + proves each transaction. Actions tagged <b>FREE</b> are
        paid by the backend; <b>NEEDS DUST</b> ones self-submit (the operator funds the DUST).
      </p>

      {/* Action list — shown even before a wallet is connected (clicking prompts a connect).
          While an op runs, the list is dimmed + non-interactive. */}
      <div
        className="form__actions"
        aria-busy={loading}
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "stretch",
          gap: 10,
          opacity: loading ? 0.5 : 1,
          pointerEvents: loading ? "none" : "auto",
          transition: "opacity 120ms ease",
        }}
      >
        {renderOp("mintShielded")}
        {renderOp("mintUnshielded")}

        {/* Swap UNSHIELDED → SHIELDED: 2-step escrow (deposit then claim). */}
        <div style={GROUP_BOX}>
          <div className="zs-field-label">Swap Unshielded → Shielded USDMx</div>
          <p className="note" style={{ margin: "0 0 4px" }}>Deposit your public USDMx, then claim it back as private.</p>
          {renderOp("deposit")}
          {renderOp("claim")}
        </div>

        {/* Swap SHIELDED → UNSHIELDED: single step. */}
        <div style={GROUP_BOX}>
          <div className="zs-field-label">Swap Shielded → Unshielded USDMx</div>
          {renderOp("unshield")}
        </div>
      </div>

      {connected && secret ? <p className="note" style={{ marginTop: 10 }}>Escrow secret held for claim: <Mono>{shortHash(secret, 8, 6)}</Mono></p> : null}
      {msg ? <div className="action-status action-status--ok" style={{ marginTop: 10 }}>{msg}</div> : null}
      {err ? <div className="buy__err" style={{ marginTop: 10 }}>{err}</div> : null}
    </section>
  );
}

/**
 * Faucet section. The presale is paid in shielded USDMx, so the USDMx swap faucet is the
 * only faucet — and it ALWAYS shows (even with no wallet connected; clicking an action then
 * prompts a connect). The Faucet tab is already hidden on mainnet (App.tsx), so no per-network
 * gate is needed here. (NIGHT is still used for DUST under the hood, but the balancer / operator
 * cover it, so there's no buyer-facing "Get NIGHT" step anymore.)
 */
export function Faucet() {
  const w = useWallet();
  const connected = w.status === "connected" && !!w.address;
  return <TokenSwapFaucet connected={connected} />;
}
