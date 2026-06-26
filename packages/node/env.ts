import { midnightNetworkConfig } from "@effectstream/midnight-contracts/midnight-env";
import { readMidnightContract } from "@effectstream/midnight-contracts/read-contract";

// Resolve the deployed PreorderSettlement contract metadata (address + abi) written
// by `midnight-contract:deploy`. Null until the contract has been deployed.
// On Preview the address is ENV-driven: PRESALE_CONTRACT_ADDRESS overrides the file's address
// (keeping the file's contract metadata for STM decoding when present).
export const midnightContract = (() => {
  const fromFile = (() => {
    try {
      return readMidnightContract("contract-preorder", {
        baseDir: new URL("../contracts-midnight/", import.meta.url).pathname,
        networkId: midnightNetworkConfig.id,
      });
    } catch {
      // No contract deployed at start — the normal state now (deploy one from the UI). The
      // PreorderState STM primitive is skipped; user deploys are tracked by the poller.
      return null;
    }
  })();
  const envAddr = process.env.PRESALE_CONTRACT_ADDRESS?.trim();
  if (envAddr) return { ...(fromFile ?? {}), contractAddress: envAddr } as typeof fromFile;
  return fromFile;
})();

// Phase 4B: the indexer GraphQL endpoint (RegularTransaction.zswapMerkleTreeRoot per
// block) the known-roots poller scrapes — the ZswapRoot sync primitive isn't in our
// @effectstream/sm version, so we read roots from the indexer (default …:8088/api/v3/graphql).
export const INDEXER_GRAPHQL = midnightNetworkConfig.indexer;

// Roots older than this window are pruned from known_roots (the chain only accepts proofs
// against roots inside its recent window). Default 14 days, env-overridable.
export const ROOT_WINDOW_SECONDS = Number(process.env["ROOT_WINDOW_SECONDS"] ?? String(60 * 60 * 24 * 14));
