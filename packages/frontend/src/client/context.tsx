import { createContext, useContext, type ReactNode } from "react";
import type { PresaleClient, PresaleMode } from "./PresaleClient";
import { harnessClient } from "./HarnessClient";
import { chainClient } from "./ChainClient";

// Mode is selected via VITE_PRESALE_MODE (default "harness"):
//  - "harness" → HarnessClient: the test harness builds/proves everything (demo + e2e).
//  - "chain"   → ChainClient: real on-chain reads from the sync-node (write/wallet path
//                lands in later phases).
const RAW_MODE = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_PRESALE_MODE;
export const PRESALE_MODE: PresaleMode = RAW_MODE === "chain" ? "chain" : "harness";

function selectClient(): PresaleClient {
  return PRESALE_MODE === "chain" ? chainClient : harnessClient;
}

const PresaleClientContext = createContext<PresaleClient>(harnessClient);

export function PresaleClientProvider({ children }: { children: ReactNode }) {
  const client = selectClient();
  // Dev-only: expose the active client for headless spikes/diagnostics (stripped from
  // production builds — import.meta.env.DEV is false there).
  if ((import.meta as { env?: Record<string, unknown> }).env?.DEV && typeof window !== "undefined") {
    (window as unknown as { __presaleClient?: unknown }).__presaleClient = client;
  }
  return <PresaleClientContext.Provider value={client}>{children}</PresaleClientContext.Provider>;
}

/** The active PresaleClient. The UI talks only to this, never to `api` directly. */
export function usePresaleClient(): PresaleClient {
  return useContext(PresaleClientContext);
}
