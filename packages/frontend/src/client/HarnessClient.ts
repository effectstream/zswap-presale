// The harness-backed PresaleClient: every call is a server-side operation on the
// test harness (:3340), which holds all keys, builds + proves offers, and routes
// through the balancing batcher. This is the DEMO/e2e backend — unchanged behavior;
// it just now sits behind the PresaleClient interface.

import { api, subscribeEvents } from "../api";
import type { PresaleClient } from "./PresaleClient";
import { listCampaigns, trackContract } from "./syncApi";

export const harnessClient: PresaleClient = {
  mode: "harness",

  getState: (signal) => api.getState(signal),
  subscribeEvents: (onEvent, onError) => subscribeEvents(onEvent, onError),

  // The multi-presale registry lives in the sync-node (/sync), reachable in both modes.
  listCampaigns: (signal) => listCampaigns(signal),
  trackContract: (address) => trackContract(address),

  buildOffers: (body) => api.buildOffers(body),
  exchange: (walletIds) => api.exchange(walletIds),
  cancel: (walletIds) => api.cancel(walletIds),

  deploy: (body) => api.deploy(body),
  withdraw: () => api.withdraw(),
  walletsBatch: (body) => api.walletsBatch(body),
  createWallet: (body) => api.createWallet(body),
  fundWallet: (id, body) => api.fundWallet(id, body),
};
