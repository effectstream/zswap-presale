/**
 * deploy.ts — redeploy a fresh PreorderSettlement campaign.
 *
 * Thin wrapper over @effectstream/midnight-contracts/deploy.deployMidnightContract
 * (the same call the template's contracts-midnight/deploy.ts uses). On success it
 * resets the harness store and re-points it at the new address. The deploy helper
 * itself writes the new address into contract-preorder.undeployed.json.
 */

import { deployMidnightContract, type DeployConfig } from "@effectstream/midnight-contracts/deploy";
import { midnightNetworkConfig } from "@effectstream/midnight-contracts/midnight-env";
import { PreorderContract, witnesses } from "@midnight-preorder/contract-preorder";

import { store } from "./store.ts";
import { emit } from "./events.ts";
import { CONTRACTS_MIDNIGHT, PRIVATE_STATE_ID, PRIVATE_STATE_STORE } from "./midnight.ts";
import { stopAllBuyers } from "./wallet-manager.ts";

// Token domain separators — must match the colors midnight.ts derives (07×32 / 08×32).
const TICKET_DOMAIN = new Uint8Array(32).fill(0x07);
const TOKEN_DOMAIN = new Uint8Array(32).fill(0x08);

export interface DeployParams {
  price?: bigint;
  target?: bigint;
  /** human-readable names baked onto the contract ledger (self-describing) */
  ticketName?: string;
  tokenName?: string;
}

export async function redeploy(params: DeployParams = {}): Promise<{ contractAddress: string }> {
  const price = params.price ?? 10n;
  const target = params.target ?? 100n;
  const tokenName = (params.tokenName ?? "Batata").trim() || "Batata";
  const ticketName = (params.ticketName ?? `Ticket-${tokenName}`).trim() || `Ticket-${tokenName}`;

  emit("deploy", `deploying PreorderSettlement (price=${price}, target=${target}, ticket="${ticketName}", token="${tokenName}")…`, {
    price,
    target,
    ticketName,
    tokenName,
  });

  const config: DeployConfig = {
    contractName: "contract-preorder",
    contractFileName: "contract-preorder.json",
    contractClass: (PreorderContract as any).Contract,
    witnesses,
    privateStateId: PRIVATE_STATE_ID,
    initialPrivateState: {},
    privateStateStoreName: PRIVATE_STATE_STORE,
    // baseDir so the deploy helper finds contract-preorder regardless of cwd.
    baseDir: CONTRACTS_MIDNIGHT,
    // initialState(ctx, initPrice, initDomain, initTarget, initTokenDomain, initTicketName, initTokenName)
    deployArgs: [price, TICKET_DOMAIN, target, TOKEN_DOMAIN, ticketName, tokenName],
  };

  const contractAddress = await deployMidnightContract(config, {
    id: midnightNetworkConfig.id,
    indexer: midnightNetworkConfig.indexer,
    indexerWS: midnightNetworkConfig.indexerWS,
    node: midnightNetworkConfig.node,
    proofServer: midnightNetworkConfig.proofServer,
  });

  // Stop buyer wallets from the previous campaign, reset the store, re-point.
  await stopAllBuyers();
  store.resetForRedeploy();
  store.contractAddress = contractAddress;
  emit("deploy", `deployed at ${contractAddress}`, { contractAddress });
  return { contractAddress };
}
