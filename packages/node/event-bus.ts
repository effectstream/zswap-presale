import { EventEmitter } from "node:events";

export type AppEvent =
  | {
      type: "exchange";
      contractAddress: string;
      exchangeCount: number;
      tokensSold: string;
      nightReceived: string;
      status: string;
    }
  | { type: "sale_locked"; contractAddress: string }
  | { type: "contract_tracked"; contractAddress: string }
  | { type: "offer_reaped"; offerId: string; nullifier: string };

export const eventBus = new EventEmitter();
eventBus.setMaxListeners(50);

export function emitAppEvent(event: AppEvent): void {
  eventBus.emit("app_event", event);
}
