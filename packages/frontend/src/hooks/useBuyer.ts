import { useCallback, useEffect, useState } from "react";
import { usePresaleClient } from "../client/context";
import { approveOrThrow } from "../client/walletPrompt";
import { useReportBusy } from "../client/busyStore";
import type { HarnessState, Offer, Wallet } from "../types";

// ── "You", the buyer ─────────────────────────────────────────────────────────
// The backend has no in-browser wallet yet (README "Next steps"); a buyer is a
// harness-managed wallet. We model a single browser user as the set of buyer
// wallets they created here, remembered in localStorage (mirrors the reference's
// `zswap_presale_tickets`). Each prepurchase mints one funded buyer wallet +
// builds its USDMx→TOKENX offer; post-90% it also self-serves the exchange so the
// purchase settles immediately. Pre-90% the offer stays committed (pending) until
// the operator runs the intermediary batch ("Start 90% flow").

const KEY = "zswap_presale_buyers";

function load(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export interface UseBuyer {
  /** Buyer wallet ids this browser created. */
  ids: string[];
  /** My wallets, resolved from the live state (so balances/tokens are current). */
  myWallets: Wallet[];
  /** My still-pending exchange offers (committed, awaiting the 90% batch). */
  myPending: Offer[];
  /** TOKENX I already hold (settled). */
  heldTokens: number;
  /** TOKENX committed but not yet settled. */
  committedTokens: number;
  /** USDMx committed in pending offers. */
  committedNight: number;
  /** Buy `qty` tickets — creates+funds a wallet, builds the offer, settles if past 90%. */
  prepurchase: (qty: number) => Promise<void>;
  /** Return one of my holdings for a USDMx refund (while open). */
  cancelHolding: (walletId: string) => Promise<void>;
  /** Return all my holdings for a USDMx refund (while open). */
  cancelAll: () => Promise<void>;
  /** Forget the local buyer identity (does not touch chain). */
  forget: () => void;
  busy: boolean;
  busyId: string | null;
  error: string | null;
  done: string | null;
}

export function useBuyer(state: HarnessState | null, refresh: () => void, targetContract?: string): UseBuyer {
  const client = usePresaleClient();
  const [ids, setIds] = useState<string[]>(load);
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // TOKENX held in the persistent wallet for the targeted contract (read from the
  // wallet itself, not operator state). Set after a buy + on contract change.
  const [heldTokens, setHeldTokens] = useState(0);
  // Holdings come back in BASE units; the UI shows FULL tokens. (Campaign counts are
  // already normalized to full tokens in mapCampaign; holdings are read raw from chain.)
  const scale = 10 ** (state?.campaign?.decimals ?? 8);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(ids));
    } catch {
      /* ignore quota / disabled storage */
    }
  }, [ids]);

  // Refresh holdings for the selected contract when the wallet is already connected
  // (don't trigger a heavy connect just to peek — holdings appear after the first buy).
  useEffect(() => {
    if (!targetContract) return;
    let cancelled = false;
    void (async () => {
      const { isConnected, holdingsFor } = await import("../client/walletStore");
      if (!isConnected()) return;
      try {
        const h = await holdingsFor(targetContract);
        if (!cancelled) {
          const held = Number(h.tokens) / scale;
          setHeldTokens(held);
          if (held > 0) setCommittedTokens(0); // settled into holdings → clear the pending indicator
        }
      } catch {
        /* leave the last known value */
      }
    })();
    return () => {
      cancelled = true;
    };
    // Re-read holdings when the global sale advances too (a 90% batch settling our commit bumps
    // tokensSold without a local `done`), so the pending segment clears once it's actually on-chain.
  }, [targetContract, done, state?.campaign?.tokensSold]);

  const myWallets: Wallet[] = [];
  const myPending: Offer[] = [];
  // Optimistic "committed but not yet settled" amount: set the instant a gated (pre-90%) commit is
  // accepted, cleared once those tokens settle into holdings. Drives the animated pending segment on
  // the progress bar — it shows what WILL happen, distinct from what's already settled on-chain.
  const [committedTokens, setCommittedTokens] = useState(0);
  const committedNight = committedTokens * (state?.campaign?.price ?? 0);

  const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

  const prepurchase = useCallback(
    async (qty: number) => {
      const campaign = state?.campaign;
      // Prefer the on-chain SYMBOL, then the name, then a generic fallback.
      const ticker = campaign?.tokenSymbol?.trim() || campaign?.tokenName?.trim() || "TOKENX";
      if (!campaign || qty <= 0) return;
      setBusy(true);
      setError(null);
      setDone(null);
      try {
        const buyable = campaign.threshold90 === 0 || campaign.tokensSold >= campaign.threshold90;
        // Wallet-style approval before signing (shows what the buyer is committing to).
        const cost = (campaign.price ?? 0) * qty;
        await approveOrThrow(
          {
            kind: "sign",
            title: buyable ? "Approve purchase" : "Approve commitment",
            subtitle: `${campaign.tokenName?.trim() || ticker} presale`,
            rows: [
              { label: buyable ? "Buy" : "Commit", value: `${qty.toLocaleString()} ${ticker}` },
              { label: "Pay", value: `${cost.toLocaleString()} USDMx` },
            ],
            approveLabel: "Approve",
          },
          buyable ? "Purchase" : "Commitment",
        );
        if (buyable) {
          // Gate-free / post-90%: the connected wallet builds + proves + submits its OWN
          // exchange directly — it executes immediately.
          const r = (await client.buy(qty, targetContract)) as { txHash?: string; tokens?: string } | undefined;
          // The buy returns the persistent wallet's TOKENX balance (base units) for this contract.
          if (r?.tokens !== undefined) setHeldTokens(Number(r.tokens) / scale);
          setDone(`Bought ${qty.toLocaleString()} ${ticker}${r?.txHash ? ` — tx ${r.txHash.slice(0, 10)}…` : ""}`);
        } else {
          // Pre-90% gated: the buyer can't self-serve (the gate needs the intermediary
          // secret), so build + prove their OWN offer and POST it. The operator merges it
          // into the gated exchange and settles it once the sale reaches 90%.
          if (!client.postOffer) throw new Error("committing offers isn't supported in this mode");
          await client.postOffer(qty, targetContract);
          setCommittedTokens((c) => c + qty); // optimistic: grow the pending bar segment immediately
          setDone(`Committed ${qty.toLocaleString()} ${ticker} — settles when the sale reaches 90%`);
        }
        refresh();
      } catch (e) {
        setError(msg(e));
      } finally {
        setBusy(false);
      }
    },
    [state, refresh, client, targetContract],
  );

  const cancelHolding = useCallback(
    async (walletId: string) => {
      setBusyId(walletId);
      setError(null);
      setDone(null);
      try {
        await client.cancel([walletId]);
        setDone("Refunded — TOKENX returned for USDMx");
        refresh();
      } catch (e) {
        setError(msg(e));
      } finally {
        setBusyId(null);
      }
    },
    [refresh, client],
  );

  const cancelAll = useCallback(async () => {
    const withTokens = myWallets.filter((w) => w.tokens > 0).map((w) => w.id);
    if (withTokens.length === 0) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await client.cancel(withTokens);
      setDone("Refunded all holdings");
      refresh();
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  }, [myWallets, refresh, client]);

  const forget = useCallback(() => setIds([]), []);

  // Block the page (via <BusyOverlay>) while any buyer action (commit/buy/cancel) is in flight.
  useReportBusy(busy || busyId !== null);

  return {
    ids,
    myWallets,
    myPending,
    heldTokens,
    committedTokens,
    committedNight,
    prepurchase,
    cancelHolding,
    cancelAll,
    forget,
    busy,
    busyId,
    error,
    done,
  };
}
