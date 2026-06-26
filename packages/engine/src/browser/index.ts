// Browser engine — the buyer's chain-mode surface. Pulls in the heavy Midnight SDK
// (ledger-v8 / onchain-runtime WASM), so import this lazily (dynamic import) so it
// never lands in the initial bundle.

export {
  fetchMidnightConfig,
  connectLocalWallet,
  listExtensionWallets,
  connectExtensionWallet,
  type MidnightConfig,
  type ConnectedWallet,
  type ExtensionWalletOption,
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
export {
  mintShielded as swapMintShielded,
  mintUnshielded as swapMintUnshielded,
  depositForShield as swapDepositForShield,
  claimShield as swapClaimShield,
  unshield as swapUnshield,
} from "./tokenswap.ts";
export { readHoldings, readHoldingsAcross } from "./holdings.ts";
export { serializeWalletState, type CachedWalletState } from "./facade.ts";
export { generateMnemonic, mnemonicToSeedHex, seedHexToMnemonic, isValidMnemonic } from "./mnemonic.ts";
