import {
  ConfigBuilder,
  ConfigNetworkType,
  ConfigSyncProtocolType,
} from "@effectstream/config";
import { PrimitiveTypeMidnightGeneric, PrimitiveTypeMidnightNullifier } from "@effectstream/sm/builtin";
import { midnightNetworkConfig } from "@effectstream/midnight-contracts/midnight-env";
import { PreorderContract } from "@midnight-preorder/contract-preorder";
import { getConnection, getPage } from "@effectstream/db";

import { midnightContract } from "./env.ts";

const mainSyncProtocolName = "mainNtp";
let launchStartTime: number | undefined;

const dbConn = getConnection();
try {
  // The earliest pagination page for the main protocol — via the framework's pgtyped
  // query (no raw SQL). `page` is JSONB; we only need its `root` timestamp.
  const rows = await getPage.run({ protocol_name: mainSyncProtocolName }, dbConn);
  if (!rows.length) {
    throw new Error("DB is empty");
  }
  const { page, page_number } = rows[0];
  launchStartTime = (page as { root: number }).root - page_number * 1000;
} catch {
  // DB not initialized yet — start the NTP clock now.
}

export const config = new ConfigBuilder()
  .setNamespace((builder) => builder.setSecurityNamespace("midnight-preorder-node"))
  .buildNetworks((builder) =>
    builder
      .addNetwork({
        name: "ntp",
        type: ConfigNetworkType.NTP,
        startTime: launchStartTime ?? new Date().getTime(),
        blockTimeMS: 1000,
      })
      .addNetwork({
        name: "midnight",
        type: ConfigNetworkType.MIDNIGHT,
        networkId: midnightNetworkConfig.id,
        nodeUrl: midnightNetworkConfig.node,
      })
  )
  .buildDeployments((builder) => builder)
  .buildSyncProtocols((builder) =>
    builder
      .addMain(
        (networks) => networks.ntp,
        () => ({
          name: mainSyncProtocolName,
          type: ConfigSyncProtocolType.NTP_MAIN,
          chainUri: "",
          startBlockHeight: 1,
          pollingInterval: 1000,
        }),
      )
      .addParallel(
        (networks) => (networks as any).midnight,
        () => ({
          name: "parallelMidnight",
          type: ConfigSyncProtocolType.MIDNIGHT_PARALLEL,
          startBlockHeight: 1,
          pollingInterval: 1000,
          delayMs: 18000,
          indexer: midnightNetworkConfig.indexer,
          indexerWs: midnightNetworkConfig.indexerWS,
        }),
      )
  )
  .buildPrimitives((builder) => {
    // The boot contract (if one is deployed at start) is indexed per-block by the
    // PreorderState STM primitive. There is NO contract deployed at start anymore, so
    // skip it when none is present — user-deployed presales are picked up by the runtime
    // poller (tracked_contracts) instead. The nullifier primitive always runs.
    let b = builder;
    if (midnightContract) {
      const bootAddress = midnightContract.contractAddress;
      b = b.addPrimitive(
        (syncProtocols) => (syncProtocols as any).parallelMidnight,
        () => ({
          name: "PreorderState",
          type: PrimitiveTypeMidnightGeneric,
          startBlockHeight: 1,
          contractAddress: bootAddress,
          stateMachinePrefix: "preorder-state",
          // Decode the contract ledger into named fields (price, targetTokens,
          // tokensSold, nightReceived, exchangeCount, cancelCount, status, nightVault, …).
          contract: { ledger: PreorderContract.ledger },
          networkId: midnightNetworkConfig.id,
        }),
      );
    }
    return b.addPrimitive(
      (syncProtocols) => (syncProtocols as any).parallelMidnight,
      () => ({
        // Phase 4B: index every shielded nullifier spend on chain → spent_nullifiers,
        // so the offer validator can reject offers referencing an already-spent coin.
        name: "Midnight-Nullifier",
        type: PrimitiveTypeMidnightNullifier,
        startBlockHeight: 1,
        stateMachinePrefix: "midnight-nullifier",
        networkId: midnightNetworkConfig.id,
      }),
    );
  })
  .build();
