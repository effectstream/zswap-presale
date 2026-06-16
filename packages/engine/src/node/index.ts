// Node engine — wallet build + provider stack + submission for the operator service
// and tests. Node-only (uses @effectstream/midnight-contracts node providers,
// @polkadot/api). Never imported by the browser (the exports map keeps these out of
// the web bundle).

export * from "../core/index.ts";
export {
  CONTRACTS_MIDNIGHT,
  MANAGED_DIR,
  PRIVATE_STATE_ID,
  PRIVATE_STATE_STORE,
  MASTER_SEED,
  BALANCER_URL,
  networkUrls,
} from "./config.ts";
export { buildWallet, stopWallet, cpkBytes, type ManagedWallet } from "./wallet.ts";
export { buildProviders } from "./providers.ts";
export { submitToNode, submitViaBalancer } from "./submit.ts";
