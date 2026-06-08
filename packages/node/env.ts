import { midnightNetworkConfig } from "@effectstream/midnight-contracts/midnight-env";
import { readMidnightContract } from "@effectstream/midnight-contracts/read-contract";

// Resolve the deployed PreorderSettlement contract metadata (address + abi) written
// by `midnight-contract:deploy`. Null until the contract has been deployed.
export const midnightContract = (() => {
  try {
    return readMidnightContract("contract-preorder", {
      baseDir: new URL("../contracts-midnight/", import.meta.url).pathname,
      networkId: midnightNetworkConfig.id,
    });
  } catch (error) {
    console.error("[Midnight contract read error]", error);
    return null;
  }
})();
