/**
 * deploy.ts — redeploy a fresh ZSwapPresale campaign.
 *
 * Thin wrapper over @effectstream/midnight-contracts/deploy.deployMidnightContract
 * (the same call the template's contracts-midnight/deploy.ts uses). On success it
 * resets the harness store and re-points it at the new address. The deploy helper
 * itself writes the new address into contract-preorder.undeployed.json.
 *
 * Per-deploy, we generate fresh 32-byte role secrets (intermediary + owner) and a
 * public authSalt. The constructor stores only persistentHash([authSalt, secret])
 * for each role; the SECRETS are kept in the store so exchange (intermediary-gated
 * before 90%) and withdraw (owner-gated) can supply them at call time. The
 * commitments are derived from the witnesses we pass here, so the witness map and
 * the initial private state must carry the SAME secrets.
 */

import { deployMidnightContract, type DeployConfig } from "@effectstream/midnight-contracts/deploy";
import { midnightNetworkConfig } from "@effectstream/midnight-contracts/midnight-env";
import { PreorderContract, createWitnesses } from "@midnight-preorder/contract-preorder";

import { store } from "./store.ts";
import { emit } from "./events.ts";
import { CONTRACTS_MIDNIGHT, PRIVATE_STATE_ID, PRIVATE_STATE_STORE } from "./midnight.ts";
import { stopAllBuyers } from "./wallet-manager.ts";

// Token domain separator — must match the TOKENX color midnight.ts derives (08×32).
const TOKEN_DOMAIN = new Uint8Array(32).fill(0x08);

function rand32(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32));
}

export interface DeployParams {
  /** NIGHT per 1 FULL token. */
  price?: bigint;
  /** Total supply in FULL tokens (scaled to base units on-chain by 10^decimals). */
  target?: bigint;
  /** Optional BASE-unit 90% threshold override (0 = gate-free). Defaults to 90% of N. */
  threshold90?: bigint;
  /** Token decimals; 1 full token = 10^decimals base units. Default 8. */
  decimals?: number;
  /** NIGHT destination: released (1, owner may withdraw after lock) or locked (0, frozen forever). Default released. */
  nightReleased?: boolean;
  /** human-readable TOKENX name baked onto the contract ledger (self-describing) */
  tokenName?: string;
}

export async function redeploy(params: DeployParams = {}): Promise<{ contractAddress: string }> {
  const price = params.price ?? 1n; // NIGHT per full token
  const decimals = BigInt(params.decimals ?? 8);
  const scale = 10n ** decimals; // base units per full token
  // The UI sends supply in FULL tokens; the contract works in base units.
  const targetFull = params.target ?? 1_000_000n;
  const target = targetFull * scale; // base units (N)
  const threshold90 = params.threshold90 ?? (target * 90n) / 100n; // base units (override allows gate-free=0)
  const nightMode = params.nightReleased === false ? 0n : 1n; // default released (1)
  const tokenName = (params.tokenName ?? "Batata").trim() || "Batata";

  // Per-deploy role secrets + public salt. The constructor commits to these.
  const intermediarySecret = rand32();
  const ownerSecret = rand32();
  const authSalt = rand32();

  emit(
    "deploy",
    `deploying ZSwapPresale (price=${price}/full, decimals=${decimals}, supply=${targetFull} full = ${target} base, threshold90=${threshold90}, nightMode=${nightMode}, token="${tokenName}")…`,
    { price, decimals, scale, targetFull, target, threshold90, nightMode, tokenName },
  );

  const config: DeployConfig = {
    contractName: "contract-preorder",
    contractFileName: "contract-preorder.json",
    contractClass: (PreorderContract as any).Contract,
    // The witness map MUST return the real secrets so the constructor computes the
    // matching commitments (intermediaryAuth / ownerAuth).
    witnesses: createWitnesses(intermediarySecret, ownerSecret),
    privateStateId: PRIVATE_STATE_ID,
    initialPrivateState: { intermediarySecret, ownerSecret },
    privateStateStoreName: PRIVATE_STATE_STORE,
    // baseDir so the deploy helper finds contract-preorder regardless of cwd.
    baseDir: CONTRACTS_MIDNIGHT,
    // initialState(ctx, initTokenDomain, initPrice, initDecimals, initScale, initTarget, initThreshold90, initAuthSalt, initNightMode, initTokenName)
    deployArgs: [TOKEN_DOMAIN, price, decimals, scale, target, threshold90, authSalt, nightMode, tokenName],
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
  // Persist the secrets so exchange/withdraw can supply them.
  store.secrets = { intermediarySecret, ownerSecret, authSalt };
  emit("deploy", `deployed at ${contractAddress}`, { contractAddress });
  return { contractAddress };
}
