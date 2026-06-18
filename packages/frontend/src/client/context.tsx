import { createContext, useContext, type ReactNode } from "react";
import type { PresaleClient } from "./PresaleClient";
import { presaleClient } from "./ChainClient";

// The app is chain-only: buyer actions are built + proved + submitted in the browser
// (via @midnight-preorder/engine/browser); operator/intermediary actions delegate to
// the operator service (/api). There is a single PresaleClient implementation.

const PresaleClientContext = createContext<PresaleClient>(presaleClient);

export function PresaleClientProvider({ children }: { children: ReactNode }) {
  // Dev-only: expose the client for headless spikes/diagnostics (stripped from prod).
  if ((import.meta as { env?: Record<string, unknown> }).env?.DEV && typeof window !== "undefined") {
    (window as unknown as { __presaleClient?: unknown }).__presaleClient = presaleClient;
  }
  return <PresaleClientContext.Provider value={presaleClient}>{children}</PresaleClientContext.Provider>;
}

/** The PresaleClient. The UI talks only to this, never to `api` directly. */
export function usePresaleClient(): PresaleClient {
  return useContext(PresaleClientContext);
}
