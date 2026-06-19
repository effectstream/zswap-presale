// React state over the persistent wallet store — exposes connect/disconnect + the connected
// address, kind, and network, so the header can show a wallet-connect affordance.
// Connecting brings up EITHER the real injected wallet (Lace) or the local seed facade; the
// buy/cancel flow + holdings reads reuse the same cached connection from walletStore.

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import {
  getWallet,
  connectInjected,
  walletAddress,
  walletKind,
  isConnected,
  disconnect as storeDisconnect,
} from "./walletStore";

export interface WalletState {
  status: "idle" | "connecting" | "connected" | "error";
  address: string | null;
  /** Which wallet kind is connected: "injected" (Lace) or "local" (seed). */
  kind: "local" | "injected" | null;
  networkId: string | null;
  error: string | null;
  /** Connect a wallet. Defaults to the injected browser wallet (Lace). */
  connect: (opts?: { kind?: "local" | "injected"; walletName?: string }) => Promise<void>;
  disconnect: (forget?: boolean) => void;
}

const WalletContext = createContext<WalletState | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<WalletState["status"]>(isConnected() ? "connected" : "idle");
  const [address, setAddress] = useState<string | null>(walletAddress());
  const [kind, setKind] = useState<WalletState["kind"]>(walletKind());
  const [networkId, setNetworkId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Learn the network up front so the connect menu can offer the right options.
  useEffect(() => {
    let cancelled = false;
    fetch("/sync/api/midnight/config", { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => {
        if (!cancelled && c) setNetworkId(String(c.networkId ?? ""));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const connect = useCallback(async (opts?: { kind?: "local" | "injected"; walletName?: string }) => {
    const want = opts?.kind ?? "injected";
    setStatus("connecting");
    setError(null);
    try {
      const { fetchMidnightConfig } = await import("@midnight-preorder/engine/browser");
      const cfg = await fetchMidnightConfig();
      setNetworkId(cfg.networkId);
      if (want === "injected") {
        const w = await connectInjected(cfg, opts?.walletName);
        setAddress(w.shieldedAddress);
        setKind("injected");
      } else {
        const w = await getWallet(cfg);
        setAddress(w.shieldedAddressBech32 ?? w.shieldedAddress ?? null);
        setKind("local");
      }
      setStatus("connected");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus("error");
    }
  }, []);

  const disconnect = useCallback((forget?: boolean) => {
    storeDisconnect({ forget });
    setAddress(null);
    setKind(null);
    setStatus("idle");
  }, []);

  return (
    <WalletContext.Provider value={{ status, address, kind, networkId, error, connect, disconnect }}>
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet(): WalletState {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used within a WalletProvider");
  return ctx;
}
