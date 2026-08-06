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

import { deployContract } from "@midnight-ntwrk/midnight-js-contracts";
import { writeFileSync } from "node:fs";
import { createWitnesses } from "@midnight-preorder/contract-preorder";

import { store } from "./store.ts";
import { emit } from "./events.ts";
import { PRIVATE_STATE_ID, ADDRESS_JSON, derivePresaleSecrets } from "./midnight.ts";
import { stopAllBuyers, getMasterProviders } from "./wallet-manager.ts";
import { getTokenswapAddress } from "./tokenswap.ts";
import { getCompiledContract } from "./contract.ts";

// Token domain separator — must match the TOKENX color midnight.ts derives (08×32). It's
// also the USDMx domain (the tokenswap deploys with the same 0x08×32), so the presale
// reconstructs the USDMx color as tokenType(TOKEN_DOMAIN, tokenswapAddr).
const TOKEN_DOMAIN = new Uint8Array(32).fill(0x08);

/** A 64-hex contract address → raw 32 bytes (the form the constructor's Bytes<32> wants). */
function addrToBytes(addr: string): Uint8Array {
  const hex = addr.replace(/^0x/, "");
  return Uint8Array.from((hex.match(/.{2}/g) ?? []).map((b) => parseInt(b, 16)));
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
  /** human-readable token NAME baked onto the contract ledger (self-describing) */
  tokenName?: string;
  /** short token SYMBOL / ticker baked onto the contract ledger (self-describing) */
  tokenSymbol?: string;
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
  // Symbol defaults to an alphanumeric uppercase slug of the name when not supplied.
  const tokenSymbol =
    (params.tokenSymbol ?? "").trim() ||
    tokenName.replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase() ||
    "TKN";

  // Role secrets + public salt the constructor commits to. DETERMINISTIC from the master seed
  // (not random per-deploy), so a redeploy/restart regenerates the SAME secrets → a reused address
  // stays settle-able and the operator can re-derive them at boot without persisting anything.
  const { intermediarySecret, ownerSecret, authSalt } = derivePresaleSecrets();

  // The presale is PAID in shielded USDMx (minted by the tokenswap singleton). Resolve its
  // address FIRST — getTokenswapAddress deploys-once / validates-on-chain / redeploys-if-stale
  // — then bake it into the presale so it can reconstruct the USDMx color. Handles the address
  // changing per undeployed redeploy (and being unknown-until-deployed on static envs).
  const tokenswapAddress = await getTokenswapAddress();
  const tokenswapAddrBytes = addrToBytes(tokenswapAddress);
  emit("deploy", `presale paid in USDMx from tokenswap ${tokenswapAddress}`, { tokenswapAddress });

  emit(
    "deploy",
    `deploying ZSwapPresale (price=${price}/full, decimals=${decimals}, supply=${targetFull} full = ${target} base, threshold90=${threshold90}, nightMode=${nightMode}, token="${tokenName}" [${tokenSymbol}])…`,
    { price, decimals, scale, targetFull, target, threshold90, nightMode, tokenName, tokenSymbol },
  );

  // Deploy through the operator's LIVE master wallet (continuously synced) — NOT a throwaway.
  // deployMidnightContract built a fresh per-deploy wallet whose dust SPEND proof the node rejects as
  // stale → MalformedError::InvalidDustSpendProof (Invalid Transaction, Custom error 170). The master
  // is the same continuously-synced wallet the batcher/exchange use, so its dust spend proof verifies.
  // Mirrors exchange/cancel: getMasterProviders() + getCompiledContract(real role secrets). The witness
  // map MUST return the real secrets so the constructor computes the matching auth commitments.
  const compiledContract = getCompiledContract(createWitnesses(intermediarySecret, ownerSecret));
  const providers = await getMasterProviders();
  // initialState(ctx, initTokenDomain, initPrice, initDecimals, initScale, initTarget, initThreshold90, initAuthSalt, initNightMode, initTokenName, initTokenSymbol, initUsdmxDomain, initTokenswapAddr)
  const deployed = await deployContract(providers, {
    compiledContract,
    privateStateId: PRIVATE_STATE_ID,
    initialPrivateState: { intermediarySecret, ownerSecret },
    args: [TOKEN_DOMAIN, price, decimals, scale, target, threshold90, authSalt, nightMode, tokenName, tokenSymbol, TOKEN_DOMAIN, tokenswapAddrBytes],
  } as any);
  const contractAddress: string = deployed.deployTxData.public.contractAddress;
  // Persist the address (deployMidnightContract used to write contract-preorder.<net>.json) so a
  // restart re-loads the campaign.
  writeFileSync(ADDRESS_JSON, JSON.stringify({ contractAddress }, null, 2));

  // Stop buyer wallets from the previous campaign, reset the store, re-point.
  await stopAllBuyers();
  store.resetForRedeploy();
  store.contractAddress = contractAddress;
  // Persist the tokenswap address so the operator/buyer derive the USDMx payment color.
  store.tokenswapAddress = tokenswapAddress;
  // Persist the secrets so exchange/withdraw can supply them.
  store.secrets = { intermediarySecret, ownerSecret, authSalt };
  emit("deploy", `deployed at ${contractAddress}`, { contractAddress });
  return { contractAddress };
}
