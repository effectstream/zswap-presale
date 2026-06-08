import { EventEmitter } from "node:events";

export type AppEvent =
  | {
      type: "settlement";
      contractAddress: string;
      settlements: number;
      ticketsMinted: string;
      nightReceived: string;
      status: string;
    }
  | { type: "campaign_complete"; contractAddress: string };

export const eventBus = new EventEmitter();
eventBus.setMaxListeners(50);

export function emitAppEvent(event: AppEvent): void {
  eventBus.emit("app_event", event);
}
