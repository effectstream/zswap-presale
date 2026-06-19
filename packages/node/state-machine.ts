import type { SyncStateUpdateStream } from "@effectstream/coroutine";
import { World } from "@effectstream/coroutine";
import { Stm } from "@effectstream/sm";
import type { BaseStfInput } from "@effectstream/sm";
import type { StartConfigGameStateTransitions } from "@effectstream/runtime";

import { Buffer } from "node:buffer";

import { upsertCampaign, insertExchangeSnapshot, insertSpentNullifier } from "@midnight-preorder/database";
// deleteOfferByNullifier via NAMESPACE — pgTyped generates it (build:pgtypes) only after
// migration 003 ships; a missing named import would crash the node before it can apply the
// migration regen needs. Undefined until regen, so boot + migration succeed; restart finalizes.
import * as db from "@midnight-preorder/database";

import { grammar } from "./grammar.ts";
import { decodeCampaignState } from "./campaign-logic.ts";
import { emitAppEvent } from "./event-bus.ts";
import { midnightContract } from "./env.ts";

const stm = new Stm<typeof grammar, {}>(grammar);

// Each indexed Midnight block carries the decoded ZSwapPresale ledger state.
// We mirror the latest state into `campaign`, and append an `exchange_snapshot`
// row whenever the on-chain exchange counter advances (one batch exchanged).
stm.addStateTransition("preorder-state", function* (data) {
  const snapshot = decodeCampaignState(data.parsedInput.payload);
  if (!snapshot) {
    console.warn("[PRESALE] Could not decode campaign state at block", data.blockHeight);
    return;
  }

  const contractAddress = midnightContract?.contractAddress ?? "unknown";

  yield* World.resolve(upsertCampaign, {
    contract_address: contractAddress,
    price: snapshot.price.toString(),
    target_tokens: snapshot.targetTokens.toString(),
    threshold90: snapshot.threshold90.toString(),
    status: snapshot.status,
    night_mode: snapshot.nightMode,
    tokens_sold: snapshot.tokensSold.toString(),
    night_received: snapshot.nightReceived.toString(),
    exchange_count: Number(snapshot.exchangeCount),
    cancel_count: Number(snapshot.cancelCount),
    vault_value: snapshot.vaultValue.toString(),
    token_name: snapshot.tokenName,
    updated_height: data.blockHeight,
  });

  // Append history only on a new exchange (the UNIQUE(contract,exchange_count)
  // constraint makes the insert a no-op otherwise).
  if (snapshot.exchangeCount > 0n) {
    const inserted = yield* World.resolve(insertExchangeSnapshot, {
      contract_address: contractAddress,
      block_height: data.blockHeight,
      exchange_count: Number(snapshot.exchangeCount),
      tokens_sold: snapshot.tokensSold.toString(),
      night_received: snapshot.nightReceived.toString(),
      status: snapshot.status,
    });
    if (inserted.length > 0) {
      console.log(
        `[PRESALE] exchange #${snapshot.exchangeCount}: ${snapshot.tokensSold}/${snapshot.targetTokens} TOKENX sold, ` +
          `${snapshot.nightReceived} NIGHT banked, status=${snapshot.status}`,
      );
      emitAppEvent({
        type: "exchange",
        contractAddress,
        exchangeCount: Number(snapshot.exchangeCount),
        tokensSold: snapshot.tokensSold.toString(),
        nightReceived: snapshot.nightReceived.toString(),
        status: snapshot.status,
      });
      if (snapshot.status === "locked") {
        emitAppEvent({ type: "sale_locked", contractAddress });
      }
    }
  }

  // ── FUTURE (not built): STM-driven auto-trigger of the intermediary batcher ──
  // Today the operator starts the "90% flow" with a UI button. The ideal is to detect
  // the threshold crossing HERE and have the intermediary batcher auto-start:
  //
  //   if (snapshot.tokensSold >= snapshot.threshold90) {
  //     // Fire EXACTLY ONCE — gate on an idempotent DB flag (a UNIQUE row, like the
  //     // exchange_snapshot dedupe above) so a re-index doesn't re-fire, then publish
  //     // to the MQTT broker (@effectstream/node-sdk events / EventManager). The
  //     // intermediary batcher, subscribed cross-process, reads the DB-backed pending
  //     // ZSwaps and executes — replacing the manual /api/exchange button.
  //   }
  //
  // The other half of the ideal: users post their ZSwap offers to a DA layer; an
  // ingestion step parses + verifies them into the pending set the intermediary reads
  // (instead of the harness building + submitting the offers directly, as it does now).
});

// Canonical lowercase hex (no 0x) — MUST match the operator validator's collectNullifiers
// normalization so a stored spent nullifier compares equal to an offer's input nullifier.
function canonHex(value: unknown): string {
  if (value instanceof Uint8Array) return Buffer.from(value).toString("hex").toLowerCase();
  if (typeof value === "string") return (value.startsWith("0x") || value.startsWith("0X") ? value.slice(2) : value).toLowerCase();
  return value == null ? "" : String(value).toLowerCase();
}

// Phase 4B: the Midnight:Nullifier primitive emits one input per ZswapInput spend observed
// on chain ({ nullifier, txHash, eventId, logicalSegment }). Record it (append-only) so the
// offer validator rejects offers whose input coin is already spent (chain double-spend).
stm.addStateTransition("midnight-nullifier", function* (data) {
  const nullifier = canonHex((data.parsedInput as any)?.payload?.nullifier);
  if (!nullifier) {
    console.warn("[PRESALE] Skipping empty nullifier payload at block", data.blockHeight);
    return;
  }
  yield* World.resolve(insertSpentNullifier, { nullifier, height: data.blockHeight });
  // Reap [b]: a durable POSTed offer backed by this now-spent coin can never settle —
  // hard-delete it (offer_nullifiers cascades). canonHex above is IDENTICAL to the engine's
  // collectNullifiers normalization, so the stored offer nullifier compares equal here.
  const reaped = yield* World.resolve(db.deleteOfferByNullifier, { nullifier });
  if (reaped.length > 0) {
    console.log(`[PRESALE] reaped offer ${reaped[0].id} — input nullifier ${nullifier.slice(0, 16)}… spent at block ${data.blockHeight}`);
    emitAppEvent({ type: "offer_reaped", offerId: reaped[0].id, nullifier });
  }
});

export const gameStateTransitions: StartConfigGameStateTransitions = function* (
  _blockHeight: number,
  input: BaseStfInput,
): SyncStateUpdateStream<void> {
  yield* stm.processInput(input);
};
