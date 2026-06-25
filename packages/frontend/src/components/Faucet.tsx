import { useState, type CSSProperties } from "react";
import { useWallet } from "../client/WalletContext";
import { faucetFund, holdingsFor } from "../client/walletStore";
import * as swap from "../client/tokenswapClient";
import { Icon } from "./icons";
import { Mono, fmt, shortHash } from "./primitives";

// Public Midnight faucets for the test networks (keyed by networkId).
const PUBLIC_FAUCETS: Record<string, { label: string; url: string }> = {
  preprod: { label: "Pre-prod", url: "https://faucet.preprod.midnight.network/" },
  preview: { label: "Preview", url: "https://faucet.preview.midnight.network/" },
};

const FAUCET_NIGHT = 1000n;

type SwapOp = "mintShielded" | "mintUnshielded" | "deposit" | "claim" | "unshield";

// Per-op metadata. `fee` drives the badge: "free" = the backend balancer pays the gas
// (DUST) fee; "dust" = the op self-submits and needs DUST (the operator provisions it).
// Directions match the contract: deposit→claim is UNSHIELDED→SHIELDED (receiveUnshielded
// then mintShielded); unshield is SHIELDED→UNSHIELDED (receiveShielded then mintUnshielded).
const ACTIONS: Record<SwapOp, { label: string; desc: string; fee: "free" | "dust" }> = {
  mintShielded: { label: "Mint Shielded TOKENX", desc: "Create 1,000 private TOKENX (a ZSwap coin only you can see) in your wallet.", fee: "free" },
  mintUnshielded: { label: "Mint Unshielded TOKENX", desc: "Create 1,000 public TOKENX (an on-chain UTXO anyone can see) in your wallet.", fee: "free" },
  deposit: { label: "① Deposit", desc: "Lock 1,000 of your public TOKENX in the contract under a secret. Needs public TOKENX first (Mint Unshielded TOKENX).", fee: "dust" },
  claim: { label: "② Claim", desc: "Reveal that secret to receive the 1,000 back as private TOKENX.", fee: "free" },
  unshield: { label: "Unshield", desc: "Spend a private TOKENX coin to receive 1,000 public (UTXO) TOKENX.", fee: "free" },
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
 * TOKENX swap faucet — its OWN card, shown on undeployed/preview/preprod (not mainnet).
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
      if (op === "claim") {
        if (!secret) throw new Error("deposit first — no escrow secret to claim");
        setMsg("claim: building + proving, submitting via balancer…");
        const res = await swap.claimShield(secret);
        setSecret(null);
        setMsg(`claim ✓ — minted escrowed shielded TOKENX · tx ${shortHash(res.txHash, 10, 6)}`);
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
    <section className="zs-card pcard" style={{ marginTop: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <Icon.spark style={{ color: "var(--accent)" }} />
        <span className="pcard__name" style={{ fontSize: 17 }}>TOKENX swap</span>
      </div>
      <p className="pcard__desc" style={{ margin: "6px 0 14px" }}>
        Mint <b>shielded</b> (private) or <b>unshielded</b> (public) TOKENX, and swap between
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
          <div className="zs-field-label">Swap Unshielded → Shielded TOKENX</div>
          <p className="note" style={{ margin: "0 0 4px" }}>Deposit your public TOKENX, then claim it back as private.</p>
          {renderOp("deposit")}
          {renderOp("claim")}
        </div>

        {/* Swap SHIELDED → UNSHIELDED: single step. */}
        <div style={GROUP_BOX}>
          <div className="zs-field-label">Swap Shielded → Unshielded TOKENX</div>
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
 * Faucet section — where buyers get NIGHT, shown per network:
 *   - undeployed: a working dev faucet (the operator funds the connected wallet).
 *   - preprod / preview: a link to the matching public Midnight faucet.
 *   - mainnet: nothing (the header tab is hidden too).
 */
export function Faucet() {
  const w = useWallet();
  const net = w.networkId;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function fund() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await faucetFund(FAUCET_NIGHT);
      setMsg(`Sent ${fmt(Number(FAUCET_NIGHT))} NIGHT — syncing to your wallet…`);
      // best-effort balance read once it lands
      setTimeout(() => {
        holdingsFor("")
          .then((h) => setMsg(`Funded — wallet balance ~${fmt(Number(h.night))} NIGHT`))
          .catch(() => {});
      }, 6000);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const connected = w.status === "connected" && !!w.address;
  // TOKENX swap is its OWN card on every non-mainnet network; "Get NIGHT" is undeployed-only.
  const showSwap = !!net && net !== "mainnet";

  return (
    <>
    <section className="zs-card pcard">
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <Icon.spark style={{ color: "var(--accent)" }} />
        <span className="pcard__name" style={{ fontSize: 17 }}>Get NIGHT</span>
      </div>
      <p className="pcard__desc" style={{ margin: "6px 0 14px" }}>
        Buying a presale spends shielded <b>NIGHT</b>
        {net ? <> — this node is on <b>{net}</b>.</> : "."}
      </p>

      {/* The wallet to fund */}
      {connected ? (
        <div className="diag" style={{ marginBottom: 14 }}>
          <div className="diag__row">
            <span className="diag__label">Your wallet</span>
            <Mono title={w.address ?? undefined}>{shortHash(w.address, 12, 6)}</Mono>
          </div>
        </div>
      ) : (
        <div className="note" style={{ marginBottom: 14 }}>
          Connect a wallet first (top-right) — that's the address you'll fund.
        </div>
      )}

      {net === "undeployed" ? (
        <>
          <div className="zs-field-label" style={{ marginBottom: 8 }}>Dev faucet</div>
          <div className="form__actions">
            <button type="button" className="zs-btn zs-btn--primary zs-btn--sm" onClick={() => void fund()} disabled={busy || !connected}>
              {busy ? "Funding…" : `Fund my wallet · ${fmt(Number(FAUCET_NIGHT))} NIGHT`}
            </button>
          </div>
          <p className="note" style={{ marginTop: 10 }}>
            On the local <b>undeployed</b> network the operator funds your wallet directly. Top up here,
            then buy from the Explore tab — purchases spend your wallet's NIGHT (with change).
          </p>
        </>
      ) : net && PUBLIC_FAUCETS[net] ? (
        <>
          <div className="zs-field-label" style={{ marginBottom: 8 }}>{PUBLIC_FAUCETS[net].label} faucet</div>
          <div className="form__actions">
            <a className="zs-btn zs-btn--primary zs-btn--sm" href={PUBLIC_FAUCETS[net].url} target="_blank" rel="noopener noreferrer">
              Open {PUBLIC_FAUCETS[net].label} faucet ↗
            </a>
          </div>
          <p className="note" style={{ marginTop: 10 }}>
            Request NIGHT to your wallet address{connected ? " (above)" : ""}, then come back and buy from the Explore tab.
          </p>
        </>
      ) : (
        <p className="note">No faucet for this network.</p>
      )}

      {msg ? <div className="action-status action-status--ok" style={{ marginTop: 10 }}>{msg}</div> : null}
      {err ? <div className="buy__err" style={{ marginTop: 10 }}>{err}</div> : null}
    </section>

    {showSwap ? <TokenSwapFaucet connected={connected} /> : null}
    </>
  );
}
