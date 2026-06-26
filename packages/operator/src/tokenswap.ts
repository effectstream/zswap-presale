/**
 * tokenswap.ts — the TOKENX faucet/swap contract as a system singleton.
 *
 * The operator deploys ONE tokenswap contract (lazily, on first request) and exposes
 * its address. The four ops (mintShielded / mintUnshielded / shield / unshield) are
 * built + proven in the buyer's browser wallet and submitted via the balancer (which
 * pays DUST) — the operator never builds those txs, it only deploys + reports the
 * address. Deployed with the 0x08×32 token domain so the TOKENX color matches
 * `tokenXColor(address)` on both sides.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { deployMidnightContract, type DeployConfig } from "@effectstream/midnight-contracts/deploy";
import { midnightNetworkConfig } from "@effectstream/midnight-contracts/midnight-env";
import { createUnprovenCallTx } from "@midnight-ntwrk/midnight-js-contracts";
import { httpClientProofProvider } from "@midnight-ntwrk/midnight-js-http-client-proof-provider";
import { NodeZkConfigProvider } from "@midnight-ntwrk/midnight-js-node-zk-config-provider";
import { TokenswapContract } from "@midnight-preorder/contract-tokenswap";
import { compileTokenswapContract } from "@midnight-preorder/engine/core";

import {
  CONTRACTS_MIDNIGHT,
  buildWallet,
  stopWallet,
  fundUnshieldedMulti,
  unshieldedAddressOf,
  bootstrapFunderDust,
  readDustBalance,
  waitForUnshieldedNight,
  networkUrls,
  submitViaBalancer,
  FUNDER_DUST_NIGHT,
  FUNDER_DUST_PREREG_WAIT_MS,
  FUNDER_DUST_TIMEOUT_MS,
} from "./midnight.ts";
import { getMaster, getMasterProviders } from "./wallet-manager.ts";
import { emit } from "./events.ts";
import { store } from "./store.ts";

const TOKEN_DOMAIN = new Uint8Array(32).fill(0x08);
const TOKENSWAP_MANAGED = path.join(CONTRACTS_MIDNIGHT, "contract-tokenswap/src/managed");
const TS_PRIVATE_STATE_ID = "tokenswapPrivateState";
const TS_PRIVATE_STATE_STORE = "tokenswap-private-state";
// Network-scoped (matches the deploy helper's `contract-tokenswap.<network>.json`); avoids the
// spurious "persisted … not found on-chain → redeploy" when the right per-network file exists.
const TS_NETWORK_ID = process.env.MIDNIGHT_NETWORK_ID || "undeployed";
const ADDRESS_JSON = path.join(CONTRACTS_MIDNIGHT, `contract-tokenswap.${TS_NETWORK_ID}.json`);

let address: string | null = null;
let deploying: Promise<string> | null = null;

function readPersistedAddress(): string | null {
  // ENV pin takes precedence (Preview: addresses are env-driven); else the network-scoped file.
  const env = process.env.TOKENSWAP_CONTRACT_ADDRESS?.trim();
  if (env) return env;
  try {
    if (!existsSync(ADDRESS_JSON)) return null;
    const j = JSON.parse(readFileSync(ADDRESS_JSON, "utf8"));
    return (j.address ?? j.contractAddress ?? null) || null;
  } catch {
    return null;
  }
}

async function deploy(): Promise<string> {
  emit("tokenswap", "deploying TOKENX swap contract (domain=0x08×32)…");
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
  const addr = await deployMidnightContract(config, {
    id: midnightNetworkConfig.id,
    indexer: midnightNetworkConfig.indexer,
    indexerWS: midnightNetworkConfig.indexerWS,
    node: midnightNetworkConfig.node,
    proofServer: midnightNetworkConfig.proofServer,
  });
  emit("tokenswap", `TOKENX swap contract deployed at ${addr}`, { contractAddress: addr });
  return addr;
}

/** True if a contract exists at `addr` on-chain (the persisted address is per-chain — a
    fresh node makes it stale, so we must verify before trusting it). */
export async function contractExists(addr: string): Promise<boolean> {
  try {
    const res = await fetch(midnightNetworkConfig.indexer, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: `query{contractAction(address:"${addr}"){__typename}}` }),
    });
    const j = (await res.json()) as any;
    return j?.data?.contractAction != null;
  } catch {
    return false;
  }
}

/** The tokenswap address, deploying once on first call (concurrent calls share it). A
    persisted address is reused only if its contract still exists on-chain. */
// Cache the resolved address in BOTH the module cache and the shared store, so everything that
// derives the USDMx color (validatePostedOffer) or reports state (/api/status) sees it consistently.
function cacheAddress(a: string): string {
  address = a;
  store.tokenswapAddress = a;
  return a;
}

export async function getTokenswapAddress(): Promise<string> {
  if (address) {
    if (!store.tokenswapAddress) store.tokenswapAddress = address;
    return address;
  }
  const persisted = readPersistedAddress();
  if (persisted && (await contractExists(persisted))) return cacheAddress(persisted);
  if (persisted) emit("tokenswap", `persisted ${persisted} not found on-chain (fresh chain?) — redeploying`);
  if (!deploying) {
    deploying = deploy()
      .then((a) => cacheAddress(a))
      .finally(() => {
        deploying = null;
      });
  }
  return deploying;
}

/**
 * Provision DUST for the browser wallet identified by `seed`, so it can SELF-SUBMIT the
 * shield deposit (an unshielded spend the balancer can't sign for it). The operator builds
 * the same-seed wallet, sends it unshielded NIGHT, then runs the proven dust bootstrap
 * (accrue generationless dust → register for dust generation → wait for accrual). The
 * browser wallet (same seed) then syncs the DUST and pays its own fees. Idempotent: returns
 * early if the wallet already holds DUST.
 */
export async function provisionDustForSeed(seed: string): Promise<{ dust: string }> {
  const master = await getMaster();
  const buyer = await buildWallet(seed);
  try {
    const existing = await readDustBalance(buyer.result.wallet).catch(() => 0n);
    if (existing > 0n) {
      emit("tokenswap", `wallet already holds dust=${existing}`);
      return { dust: existing.toString() };
    }
    emit("tokenswap", `provisioning dust: funding ${FUNDER_DUST_NIGHT} unshielded NIGHT…`);
    await fundUnshieldedMulti(
      master.handle.result,
      [{ address: unshieldedAddressOf(buyer.result), amount: FUNDER_DUST_NIGHT }],
      (m) => emit("tokenswap", m),
    );
    // Wait for the buyer wallet to actually OBSERVE the unshielded NIGHT before bootstrapping
    // — fundUnshieldedMulti only submits the tx; bootstrapFunderDust otherwise sees no NIGHT
    // to register ("no unshielded NIGHT to register for dust").
    await waitForUnshieldedNight(buyer.result.wallet, FUNDER_DUST_NIGHT, 300_000, (b) =>
      emit("tokenswap", `buyer unshielded NIGHT synced=${b}`),
    );
    const dust = await bootstrapFunderDust(buyer.result, {
      preRegWaitMs: FUNDER_DUST_PREREG_WAIT_MS,
      dustWaitMs: FUNDER_DUST_TIMEOUT_MS,
      onLog: (m) => emit("tokenswap", m),
    });
    emit("tokenswap", `dust provisioned: ${dust}`, { dust });
    return { dust: dust.toString() };
  } finally {
    await stopWallet(buyer);
  }
}

/**
 * Mint `amount` shielded USDMx directly to a recipient coin public key (32 bytes), via the
 * tokenswap contract's mintShielded circuit. The master proves it; the balancer pays the
 * DUST + submits (no master/buyer DUST needed). Used to fund SIM buyers with the EXACT
 * USDMx coin they'll spend in `exchange` (mintShielded mints one coin of exactly `amount`).
 */
export async function mintUsdmxTo(coinPk: Uint8Array, amount: bigint): Promise<void> {
  const addr = await getTokenswapAddress();
  // REUSE the master's provider stack (it already holds the shared "midnight-level-db-deploy"
  // level-db lock — building a second configureMidnightNodeProviders here would deadlock on
  // that lock). Override only the zk-config + proof providers to point at the TOKENSWAP managed
  // dir so mintShielded's prover key is found. Callers serialize mints (no shared-state race).
  const base = await getMasterProviders();
  const tsZk = new NodeZkConfigProvider(TOKENSWAP_MANAGED);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const providers: any = {
    ...base,
    zkConfigProvider: tsZk,
    proofProvider: httpClientProofProvider(networkUrls.proofServer, tsZk),
  };
  providers.privateStateProvider.setContractAddress?.(addr);
  await providers.privateStateProvider.set(TS_PRIVATE_STATE_ID, {}); // tokenswap has no witness secrets
  const compiledContract = compileTokenswapContract(TOKENSWAP_MANAGED);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const callData: any = await createUnprovenCallTx(providers as never, {
    compiledContract,
    circuitId: "mintShielded",
    contractAddress: addr,
    privateStateId: TS_PRIVATE_STATE_ID,
    args: [amount, coinPk],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  // mintShielded is self-contained (the contract mints + outputs) — prove the built tx
  // directly and submit via the balancer (which adds DUST).
  const proven = await providers.proofProvider.proveTx(callData.private.unprovenTx);
  await submitViaBalancer(proven);
}

/** Network config the browser needs to build SwapCfg, plus the tokenswap address. */
export async function tokenswapConfig(): Promise<{
  contractAddress: string;
  networkId: string;
  indexerUri: string;
  indexerWsUri: string;
  proofServerUri: string;
}> {
  const contractAddress = await getTokenswapAddress();
  return {
    contractAddress,
    networkId: midnightNetworkConfig.id,
    indexerUri: midnightNetworkConfig.indexer,
    indexerWsUri: midnightNetworkConfig.indexerWS,
    proofServerUri: midnightNetworkConfig.proofServer,
  };
}
