// React state over the persistent wallet store — exposes connect/disconnect + the
// connected address + the network, so the header can show a wallet-connect affordance.
// Connecting brings up the (heavy) MidnightLocal facade; the buy flow + holdings reads
// reuse the same cached connection from walletStore.

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { getWallet, walletAddress, isConnected, disconnect as storeDisconnect } from "./walletStore";

export interface WalletState {
  status: "idle" | "connecting" | "connected" | "error";
  address: string | null;
  networkId: string | null;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: (forget?: boolean) => void;
  /** Whether the header's "Connect wallet" menu is open. Shared so other CTAs (e.g. the
      Commit button) can prompt the user to connect by opening it. */
  connectPromptOpen: boolean;
  setConnectPromptOpen: (open: boolean) => void;
}

const WalletContext = createContext<WalletState | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<WalletState["status"]>(isConnected() ? "connected" : "idle");
  const [address, setAddress] = useState<string | null>(walletAddress());
  const [networkId, setNetworkId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connectPromptOpen, setConnectPromptOpen] = useState(false);

  // Learn the network up front so the connect menu can offer the right option
  // (a local dev wallet on undeployed; a public faucet flow on real networks).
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

  const connect = useCallback(async () => {
    setStatus("connecting");
    setError(null);
    try {
      const { fetchMidnightConfig } = await import("@midnight-preorder/engine/browser");
      const cfg = await fetchMidnightConfig();
      setNetworkId(cfg.networkId);
      const w = await getWallet(cfg);
      // Prefer the human-readable Midnight address (mn_shield-addr_…); fall back to hex.
      setAddress(w.shieldedAddressBech32 ?? w.shieldedAddress ?? null);
      setStatus("connected");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus("error");
    }
  }, []);

  const disconnect = useCallback((forget?: boolean) => {
    storeDisconnect({ forget });
    setAddress(null);
    setStatus("idle");
  }, []);

  return (
    <WalletContext.Provider
      value={{ status, address, networkId, error, connect, disconnect, connectPromptOpen, setConnectPromptOpen }}
    >
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet(): WalletState {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used within a WalletProvider");
  return ctx;
}
