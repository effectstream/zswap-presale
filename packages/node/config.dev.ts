import {
  ConfigBuilder,
  ConfigNetworkType,
  ConfigSyncProtocolType,
} from "@effectstream/config";
import { PrimitiveTypeMidnightGeneric, PrimitiveTypeMidnightNullifier } from "@effectstream/sm/builtin";
import { midnightNetworkConfig } from "@effectstream/midnight-contracts/midnight-env";
import { PreorderContract } from "@midnight-preorder/contract-preorder";
import { getConnection } from "@effectstream/db";

import { midnightContract } from "./env.ts";

const mainSyncProtocolName = "mainNtp";
let launchStartTime: number | undefined;

const dbConn = getConnection();
try {
  const result = await dbConn.query(`
    SELECT * FROM effectstream.sync_protocol_pagination
    WHERE protocol_name = '${mainSyncProtocolName}'
    ORDER BY page_number ASC
    LIMIT 1
  `);
  if (!result || !result.rows.length) {
    throw new Error("DB is empty");
  }
  launchStartTime = result.rows[0].page.root -
    (result.rows[0].page_number * 1000);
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
  .buildPrimitives((builder) =>
    builder.addPrimitive(
      (syncProtocols) => (syncProtocols as any).parallelMidnight,
      () => ({
        name: "PreorderState",
        type: PrimitiveTypeMidnightGeneric,
        startBlockHeight: 1,
        contractAddress: midnightContract!.contractAddress,
        stateMachinePrefix: "preorder-state",
        // Decode the contract ledger into named fields (price, targetTokens,
        // tokensSold, nightReceived, exchangeCount, cancelCount, status, nightVault, …).
        contract: { ledger: PreorderContract.ledger },
        networkId: midnightNetworkConfig.id,
      }),
    ).addPrimitive(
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
    )
  )
  .build();
