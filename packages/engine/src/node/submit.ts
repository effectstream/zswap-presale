// Transaction submission — raw node submit (Substrate) + the two-batcher path that
// forwards a proven, pre-binding tx to the balancing-adapter batcher (which pays DUST
// + submits). Node-only (@polkadot/api).

import { ApiPromise, WsProvider } from "@polkadot/api";
import { networkUrls, BALANCER_URL } from "./config.ts";

export { BALANCER_URL } from "./config.ts";

/** Submit a finalized tx straight to the node over WS (returns the block hash). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function submitToNode(finalized: any): Promise<string> {
  const nodeWsUrl = networkUrls.node.replace(/^http/, "ws");
  const api = await ApiPromise.create({ provider: new WsProvider(nodeWsUrl), noInitWarn: true });
  const txHex =
    "0x" + Array.from(finalized.serialize() as Uint8Array, (b: number) => b.toString(16).padStart(2, "0")).join("");
  try {
    return await new Promise<string>((resolve, reject) => {
      let unsub: (() => void) | undefined;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (api.tx as any).midnight
        .sendMnTransaction(txHex)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .send((result: any) => {
          try {
            const status = result?.status;
            if (result?.dispatchError) {
              let reason = result.dispatchError.toString();
              try {
                if (result.dispatchError.isModule) {
                  const meta = api.registry.findMetaError(result.dispatchError.asModule);
                  reason = `${meta.section}.${meta.name}: ${(meta.docs ?? []).join(" ")}`;
                }
              } catch {
                /* keep raw reason */
              }
              if (unsub) unsub();
              reject(new Error(`node dispatchError: ${reason}`));
              return;
            }
            if (status?.isInBlock) {
              if (unsub) unsub();
              resolve(status.asInBlock.toHex());
            } else if (status?.isFinalized) {
              if (unsub) unsub();
              resolve(status.asFinalized.toHex());
            } else if (status?.isDropped || status?.isInvalid || status?.isUsurped) {
              if (unsub) unsub();
              reject(new Error(`node rejected tx: status=${status.type}`));
            }
          } catch (cbErr) {
            reject(cbErr instanceof Error ? cbErr : new Error(String(cbErr)));
          }
        })
        .then((u: () => void) => {
          unsub = u;
        })
        .catch((sendErr: unknown) => {
          const msg = sendErr instanceof Error ? sendErr.message : String(sendErr);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const data = (sendErr as any)?.data ? ` | data: ${(sendErr as any).data}` : "";
          reject(new Error(`node submission rejected: ${msg}${data}`));
        });
    });
  } finally {
    await api.disconnect().catch(() => {});
  }
}

/**
 * Submit a PROVEN, pre-binding ("unbound") merged tx via the balancing-adapter batcher
 * (it adds DUST fees from its OWN wallet and submits). confirmationLevel "wait-receipt"
 * returns once it's on-chain. Returns the submitted tx hash.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function submitViaBalancer(
  provenTx: any,
  opts: { txStage?: "unbound" | "finalized"; timeoutMs?: number } = {},
): Promise<string> {
  // "unbound" = proven, pre-binding (the batcher binds + DUST-balances via
  // balanceUnboundTransaction). "finalized" = already-bound tx (batcher DUST-balances via
  // balanceFinalizedTransaction) — used when we merged BOUND buyer offers and bound first.
  const txStage = opts.txStage ?? "unbound";
  const timeoutMs = opts.timeoutMs ?? 600_000;
  const hex =
    "0x" + Array.from(provenTx.serialize() as Uint8Array, (b: number) => b.toString(16).padStart(2, "0")).join("");
  const body = {
    data: {
      address: "operator",
      addressType: 0,
      input: JSON.stringify({ tx: hex, txStage }),
      timestamp: new Date().toISOString(),
      target: "midnight-balancer",
    },
    confirmationLevel: "wait-receipt",
    timeoutMs,
  };
  const res = await fetch(`${BALANCER_URL}/send-input`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs + 30_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`balancer /send-input ${res.status}: ${text.slice(0, 400)}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let out: any;
  try {
    out = JSON.parse(text);
  } catch {
    throw new Error(`balancer returned non-JSON: ${text.slice(0, 200)}`);
  }
  if (!out.success) throw new Error(`balancer reported failure: ${text.slice(0, 400)}`);
  return out.transactionHash ?? "(submitted via balancer)";
}
