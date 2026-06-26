// A tiny wallet-style approval gate. The app's built-in wallet (a seed-based Midnight
// wallet whose key lives in localStorage) is not a browser extension, so it has no native
// popup. To still FEEL like a wallet, every connect + signature routes through here: a flow
// calls `requestApproval(...)`, which surfaces a modal (WalletPrompt) and resolves to the
// user's Approve/Reject choice. Module-level state + an external store so any layer (client
// or component) can prompt without prop-drilling — same shape as walletStore.

export interface PromptRow {
  label: string;
  value: string;
}

export interface WalletPromptRequest {
  id: number;
  kind: "connect" | "sign";
  title: string;
  subtitle?: string;
  rows: PromptRow[];
  approveLabel: string;
  /** Connect-only: when true, the popup also offers "import an existing recovery phrase" (shown to a
      fresh user with no wallet yet). `onImport` connects the imported wallet; the modal then resolves
      this request as approved. Rejects with a readable message on an invalid phrase. */
  allowImport?: boolean;
  onImport?: (phrase: string) => Promise<void>;
}

let current: WalletPromptRequest | null = null;
let resolver: ((approved: boolean) => void) | null = null;
let nextId = 1;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

/** External-store subscribe (for useSyncExternalStore in the modal). */
export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** The pending request, or null. Stable reference between emits (snapshot-safe). */
export function getCurrent(): WalletPromptRequest | null {
  return current;
}

/**
 * Surface an approval request and resolve to the user's choice. If a prompt is already open,
 * the new request is auto-rejected (the UI is single-prompt; callers serialize their actions).
 */
export function requestApproval(req: Omit<WalletPromptRequest, "id">): Promise<boolean> {
  if (current) return Promise.resolve(false);
  current = { ...req, id: nextId++ };
  emit();
  return new Promise<boolean>((resolve) => {
    resolver = resolve;
  });
}

/** Resolve the open prompt (Approve = true / Reject = false) and clear it. */
export function resolveCurrent(approved: boolean): void {
  const r = resolver;
  current = null;
  resolver = null;
  emit();
  r?.(approved);
}

/** Thrown when the user rejects a prompt, so callers can surface a clean "rejected" message. */
export class WalletRejectedError extends Error {
  constructor(action = "Request") {
    super(`${action} rejected in wallet`);
    this.name = "WalletRejectedError";
  }
}

/** Convenience: prompt and throw WalletRejectedError on reject (so the caller's catch shows it). */
export async function approveOrThrow(req: Omit<WalletPromptRequest, "id">, action = "Request"): Promise<void> {
  const ok = await requestApproval(req);
  if (!ok) throw new WalletRejectedError(action);
}
