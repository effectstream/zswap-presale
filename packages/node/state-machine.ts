import type { SyncStateUpdateStream } from "@effectstream/coroutine";
import { World } from "@effectstream/coroutine";
import { Stm } from "@effectstream/sm";
import type { BaseStfInput } from "@effectstream/sm";
import type { StartConfigGameStateTransitions } from "@effectstream/runtime";

import { upsertCampaign, insertSettlementSnapshot } from "@midnight-preorder/database";

import { grammar } from "./grammar.ts";
import { decodeCampaignState } from "./campaign-logic.ts";
import { emitAppEvent } from "./event-bus.ts";
import { midnightContract } from "./env.ts";

const stm = new Stm<typeof grammar, {}>(grammar);

// Each indexed Midnight block carries the decoded PreorderSettlement ledger state.
// We mirror the latest state into `campaign`, and append a `settlement_snapshot`
// row whenever the on-chain settlement counter advances (one batch settled).
stm.addStateTransition("preorder-state", function* (data) {
  const snapshot = decodeCampaignState(data.parsedInput.payload);
  if (!snapshot) {
    console.warn("[PREORDER] Could not decode campaign state at block", data.blockHeight);
    return;
  }

  const contractAddress = midnightContract?.contractAddress ?? "unknown";

  yield* World.resolve(upsertCampaign, {
    contract_address: contractAddress,
    price: snapshot.price.toString(),
    target_tickets: snapshot.targetTickets.toString(),
    status: snapshot.status,
    tickets_minted: snapshot.ticketsMinted.toString(),
    night_received: snapshot.nightReceived.toString(),
    settlements: Number(snapshot.settlements),
    vault_value: snapshot.vaultValue.toString(),
    ticket_name: snapshot.ticketName,
    token_name: snapshot.tokenName,
    updated_height: data.blockHeight,
  });

  // Append history only on a new settlement (the UNIQUE(contract,settlements)
  // constraint makes the insert a no-op otherwise).
  if (snapshot.settlements > 0n) {
    const inserted = yield* World.resolve(insertSettlementSnapshot, {
      contract_address: contractAddress,
      block_height: data.blockHeight,
      settlements: Number(snapshot.settlements),
      tickets_minted: snapshot.ticketsMinted.toString(),
      night_received: snapshot.nightReceived.toString(),
      status: snapshot.status,
    });
    if (inserted.length > 0) {
      console.log(
        `[PREORDER] settlement #${snapshot.settlements}: ${snapshot.ticketsMinted}/${snapshot.targetTickets} tickets, ` +
          `${snapshot.nightReceived} NIGHT banked, status=${snapshot.status}`,
      );
      emitAppEvent({
        type: "settlement",
        contractAddress,
        settlements: Number(snapshot.settlements),
        ticketsMinted: snapshot.ticketsMinted.toString(),
        nightReceived: snapshot.nightReceived.toString(),
        status: snapshot.status,
      });
      if (snapshot.status === "complete") {
        emitAppEvent({ type: "campaign_complete", contractAddress });
      }
    }
  }
});

export const gameStateTransitions: StartConfigGameStateTransitions = function* (
  _blockHeight: number,
  input: BaseStfInput,
): SyncStateUpdateStream<void> {
  yield* stm.processInput(input);
};
