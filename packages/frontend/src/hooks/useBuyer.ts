import { useCallback, useEffect, useState } from "react";
import { usePresaleClient } from "../client/context";
import type { HarnessState, Offer, Wallet } from "../types";

// ── "You", the buyer ─────────────────────────────────────────────────────────
// The backend has no in-browser wallet yet (README "Next steps"); a buyer is a
// harness-managed wallet. We model a single browser user as the set of buyer
// wallets they created here, remembered in localStorage (mirrors the reference's
// `zswap_presale_tickets`). Each prepurchase mints one funded buyer wallet +
// builds its NIGHT→TOKENX offer; post-90% it also self-serves the exchange so the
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
  /** NIGHT committed in pending offers. */
  committedNight: number;
  /** TOTAL TOKENX committed across ALL buyers — drives the global progress bar. */
  globalCommittedTokens: number;
  /** Buy `qty` tickets — creates+funds a wallet, builds the offer, settles if past 90%. */
  prepurchase: (qty: number) => Promise<void>;
  /** Return one of my holdings for a NIGHT refund (while open). */
  cancelHolding: (walletId: string) => Promise<void>;
  /** Return all my holdings for a NIGHT refund (while open). */
  cancelAll: () => Promise<void>;
  /** (Lace) Refund `qty` held TOKENX → NIGHT: POSTs a cancel offer; the operator settles it
   *  immediately via the contract's `cancel` circuit (refund lands in your shielded key). */
  refund: (qty: number) => Promise<void>;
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
  // Committed (pending) offers awaiting the 90% batch: mine (the holds line) + the global
  // total (the bar). These are NOT yet in on-chain tokensSold, so without this a commit
  // would leave the bar at 0 — see the pending-offers poll below.
  const [committedTokens, setCommittedTokens] = useState(0);
  const [committedNight, setCommittedNight] = useState(0);
  const [globalCommittedTokens, setGlobalCommittedTokens] = useState(0);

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
        if (!cancelled) setHeldTokens(Number(h.tokens));
      } catch {
        /* leave the last known value */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [targetContract, done]);

  // Pre-90% commits POST a proved offer to the node's durable table (it settles at the 90%
  // batch — NOT yet in on-chain tokensSold). Poll it so the UI reflects commitments: the
  // global total drives the progress bar; mine (matched by buyer address) drives the holds line.
  useEffect(() => {
    if (!targetContract) {
      setCommittedTokens(0);
      setCommittedNight(0);
      setGlobalCommittedTokens(0);
      return;
    }
    let cancelled = false;
    const tick = async () => {
      try {
        const { listPendingOffers } = await import("../client/syncApi");
        const { walletAddress } = await import("../client/walletStore");
        const offers = await listPendingOffers(targetContract);
        if (cancelled) return;
        const mine = walletAddress();
        const myOffers = mine ? offers.filter((o) => o.buyerAddress === mine) : [];
        setGlobalCommittedTokens(offers.reduce((a, o) => a + o.tokens, 0));
        setCommittedTokens(myOffers.reduce((a, o) => a + o.tokens, 0));
        setCommittedNight(myOffers.reduce((a, o) => a + o.night, 0));
      } catch {
        /* keep last known on a transient read error */
      }
    };
    void tick();
    const handle = setInterval(() => void tick(), 5000);
    return () => {
      cancelled = true;
      clearInterval(handle);
    };
  }, [targetContract, done]);

  const myWallets: Wallet[] = [];
  const myPending: Offer[] = [];

  const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

  const prepurchase = useCallback(
    async (qty: number) => {
      const campaign = state?.campaign;
      const ticker = campaign?.tokenName?.trim() || "TOKENX";
      if (!campaign || qty <= 0) return;
      setBusy(true);
      setError(null);
      setDone(null);
      try {
        const buyable = campaign.threshold90 === 0 || campaign.tokensSold >= campaign.threshold90;
        const { walletKind } = await import("../client/walletStore");
        const kind = walletKind();
        if (kind === "injected") {
          // Wallet-first (Lace): the buyer ALWAYS POSTs a makeIntent offer; the operator
          // settles it — batched while gated (pre-90%), immediately once ungated. The buyer
          // never builds a contract call or holds the intermediary secret.
          if (!client.postOffer) throw new Error("buying isn't supported in this mode");
          await client.postOffer(qty, targetContract);
          setDone(
            buyable
              ? `Buying ${qty.toLocaleString()} ${ticker} — the operator is settling your purchase…`
              : `Committed ${qty.toLocaleString()} ${ticker} — settles when the sale reaches 90%`,
          );
        } else if (buyable) {
          // Local seed wallet, gate-free / post-90%: it builds + proves + submits its OWN
          // exchange directly — executes immediately.
          const r = (await client.buy(qty, targetContract)) as { txHash?: string; tokens?: string } | undefined;
          if (r?.tokens !== undefined) setHeldTokens(Number(r.tokens));
          setDone(`Bought ${qty.toLocaleString()} ${ticker}${r?.txHash ? ` — tx ${r.txHash.slice(0, 10)}…` : ""}`);
        } else {
          // Local seed wallet, pre-90% gated: build + prove its OWN offer and POST it; the
          // operator merges it into the gated exchange at the 90% batch.
          if (!client.postOffer) throw new Error("committing offers isn't supported in this mode");
          await client.postOffer(qty, targetContract);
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
        setDone("Refunded — TOKENX returned for NIGHT");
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

  // (Lace) Refund held TOKENX for NIGHT. The buyer never builds a contract call: it POSTs a
  // TOKENX-input-only cancel offer (makeIntent), the node routes it straight to the operator,
  // and the operator merges it into the `cancel` circuit — which refunds price·qty NIGHT to the
  // holder's shielded coin key. Settles immediately (no 90% gate on refunds, while the sale is open).
  const refund = useCallback(
    async (qty: number) => {
      const ticker = state?.campaign?.tokenName?.trim() || "TOKENX";
      if (qty <= 0) return;
      setBusy(true);
      setError(null);
      setDone(null);
      try {
        const { walletKind } = await import("../client/walletStore");
        if (walletKind() !== "injected") throw new Error("refund requires the browser wallet (Lace)");
        if (!client.postCancel) throw new Error("refund isn't supported in this mode");
        await client.postCancel(qty, targetContract);
        setDone(`Refunding ${qty.toLocaleString()} ${ticker} → NIGHT — the operator is settling…`);
        refresh();
      } catch (e) {
        setError(msg(e));
      } finally {
        setBusy(false);
      }
    },
    [state, refresh, client, targetContract],
  );

  const forget = useCallback(() => setIds([]), []);

  return {
    ids,
    myWallets,
    myPending,
    heldTokens,
    committedTokens,
    committedNight,
    globalCommittedTokens,
    prepurchase,
    cancelHolding,
    cancelAll,
    refund,
    forget,
    busy,
    busyId,
    error,
    done,
  };
}
