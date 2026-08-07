// React state over the persistent wallet store — exposes connect/disconnect + the
// connected address + the network, so the header can show a wallet-connect affordance.
// Connecting brings up the (heavy) MidnightLocal facade; the buy flow + holdings reads
// reuse the same cached connection from walletStore.

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { getWallet, importMnemonic, hasStoredWallet, walletAddress, isConnected, disconnect as storeDisconnect, connectExtension as storeConnectExtension, extensionWalletOptions } from "./walletStore";
import { requestApproval } from "./walletPrompt";

export interface WalletState {
  status: "idle" | "connecting" | "connected" | "error";
  address: string | null;
  networkId: string | null;
  error: string | null;
  /** Connect the built-in ZSwap Wallet (a seed-based Midnight wallet with a per-network key in
      localStorage). Works on every network; shows a wallet-style approval popup. */
  connect: (walletName?: string) => Promise<void>;
  /** Connect a browser-EXTENSION (DApp connector) wallet, e.g. Lace. Its keys stay in the
      extension; the buy flow then routes through the connector path (Phase 2 under test). */
  connectExtension: (walletName?: string) => Promise<void>;
  /** Currently-injected browser-extension Midnight wallets, for the connect picker. */
  listExtensions: () => Promise<{ name: string; icon: string }[]>;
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

  // Learn the network up front (shown in the wallet UI + the connect approval popup).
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

  const connect = useCallback(async (_walletName?: string) => {
    setError(null);
    try {
      const { fetchMidnightConfig } = await import("@midnight-preorder/engine/browser");
      const cfg = await fetchMidnightConfig();
      setNetworkId(cfg.networkId);
      // Wallet-style connect approval first (this app's built-in wallet has no native popup).
      const approved = await requestApproval({
        kind: "connect",
        title: "Connect to ZSwap Wallet",
        subtitle: `This site will see your ${cfg.networkId} address and balances, and ask you to approve each transaction.`,
        rows: [],
        approveLabel: "Connect",
        // Only a FRESH user (no wallet stored for this network) is offered "import a recovery phrase"
        // here — a returning user's connect just reuses their existing wallet. onImport connects the
        // imported wallet (sets the store's `connected`); the popup then resolves approved=true and the
        // getWallet() below returns that same connected wallet.
        allowImport: !hasStoredWallet(cfg.networkId),
        onImport: (phrase: string) => importMnemonic(cfg, phrase).then(() => {}),
      });
      if (!approved) {
        setStatus(isConnected() ? "connected" : "idle");
        return;
      }
      setStatus("connecting");
      // The built-in seed wallet on EVERY network — it holds its keys, so it can build + prove
      // the buyer's offer client-side (what extension wallets can't do).
      const w = await getWallet(cfg);
      // Prefer the human-readable Midnight address (mn_shield-addr_…); fall back to hex.
      setAddress(w.shieldedAddressBech32 ?? w.shieldedAddress ?? null);
      setStatus("connected");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus("error");
    }
  }, []);

  // Connect a browser-extension wallet (Lace, …). Unlike the built-in wallet there's no local
  // approval popup — the extension shows its own. On success the buy/holdings flows reuse this
  // connection (it lands in the same store slot), and the engine routes writes via the connector.
  const connectExtension = useCallback(async (walletName?: string) => {
    setError(null);
    try {
      const { fetchMidnightConfig } = await import("@midnight-preorder/engine/browser");
      const cfg = await fetchMidnightConfig();
      setNetworkId(cfg.networkId);
      setStatus("connecting");
      const w = await storeConnectExtension(cfg.networkId, walletName);
      setAddress(w.shieldedAddressBech32 ?? w.shieldedAddress ?? null);
      setStatus("connected");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus("error");
    }
  }, []);

  const listExtensions = useCallback(() => extensionWalletOptions(), []);

  const disconnect = useCallback((forget?: boolean) => {
    storeDisconnect({ forget });
    setAddress(null);
    setStatus("idle");
  }, []);

  return (
    <WalletContext.Provider
      value={{ status, address, networkId, error, connect, connectExtension, listExtensions, disconnect, connectPromptOpen, setConnectPromptOpen }}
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
