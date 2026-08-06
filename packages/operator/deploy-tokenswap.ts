/**
 * One-shot CLI deploy of the tokenswap (USDMx) contract.
 *
 * The operator deploys the tokenswap lazily, on first use (`src/tokenswap.ts`) —
 * fine for a dev stack, but it leaves the address unknown until someone exercises
 * the flow. On a hosted network the address has to be pinned in the environment
 * (`TOKENSWAP_CONTRACT_ADDRESS`) *before* the stack starts, so deploy it here and
 * copy the printed line into the operator's env file.
 *
 * Needs the same env as the operator: `MIDNIGHT_NETWORK_ID`, a funded +
 * DUST-registered `MIDNIGHT_WALLET_SEED`, `MIDNIGHT_STORAGE_PASSWORD` and
 * `MIDNIGHT_PROOF_SERVER_URL`. Writes `contract-tokenswap.<network>.json` into
 * packages/contracts-midnight — the same path `readPersistedAddress()` reads.
 *
 *   MIDNIGHT_NETWORK_ID=preview bun run packages/operator/deploy-tokenswap.ts
 */
import { deployMidnightContract, type DeployConfig } from "@effectstream/midnight-contracts/deploy";
import { midnightNetworkConfig } from "@effectstream/midnight-contracts/midnight-env";
import { TokenswapContract } from "@midnight-preorder/contract-tokenswap";

// Also applies the module's setNetworkId() side effect, as the operator does at boot.
import { CONTRACTS_MIDNIGHT } from "./src/midnight.ts";

// Must match the TOKENX/USDMx domain the operator derives its colour from.
const TOKEN_DOMAIN = new Uint8Array(32).fill(0x08);

const config: DeployConfig = {
  contractName: "contract-tokenswap",
  contractFileName: "contract-tokenswap.json",
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  contractClass: (TokenswapContract as any).Contract,
  witnesses: {},
  privateStateId: "tokenswapPrivateState",
  initialPrivateState: {},
  privateStateStoreName: "tokenswap-private-state",
  baseDir: CONTRACTS_MIDNIGHT,
  deployArgs: [TOKEN_DOMAIN],
};

const address = await deployMidnightContract(config, {
  id: midnightNetworkConfig.id,
  indexer: midnightNetworkConfig.indexer,
  indexerWS: midnightNetworkConfig.indexerWS,
  node: midnightNetworkConfig.node,
  proofServer: midnightNetworkConfig.proofServer,
});

console.log(`\nTOKENSWAP_CONTRACT_ADDRESS=${address}`);
