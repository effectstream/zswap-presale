// Browser engine — the buyer's chain-mode surface. Pulls in the heavy Midnight SDK
// (ledger-v8 / onchain-runtime WASM), so import this lazily (dynamic import) so it
// never lands in the initial bundle.

export {
  fetchMidnightConfig,
  connectLocalWallet,
  type MidnightConfig,
  type ConnectedWallet,
  type NetworkUrls,
} from "./wallet.ts";
export {
  readContractLedger,
  buildBrowserProviders,
  joinContract,
  exchangeClientSide,
  PRESALE_PRIVATE_STATE_ID,
  type LedgerSummary,
} from "./providers.ts";
export { buildProveSubmitExchange, buildBuyerOffer } from "./exchange.ts";
export { readHoldings, readHoldingsAcross } from "./holdings.ts";
export {
  listInjectedWallets,
  hasInjectedWallet,
  connectInjectedWallet,
  buildBuyOfferViaConnector,
  buildCancelOfferViaConnector,
  readInjectedHoldings,
  type InjectedWallet,
  type InjectedWalletOption,
  type ConnectorAPI,
} from "./injected.ts";
