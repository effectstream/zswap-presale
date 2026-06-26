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

// ── Preview-network sync config ───────────────────────────────────────────────
// Same shape as config.dev.ts, but the Midnight sync window is ENV-DRIVEN so it can be
// tuned per deployment. On the long Preview chain we must NOT start at block 1 (that would
// resync the whole chain); instead we start a window back (~1 day) so `spent_nullifiers`
// has recent history for offer-liveness checks. For the real deployment a larger lookback
// (or full history) can be set via the same env vars.
//
//   SYNC_START_BLOCK_HEIGHT  explicit start height (wins if set)
//   SYNC_LOOKBACK_BLOCKS     when no explicit start: start = chainTip - this (default ≈ 1 day)
//   SYNC_POLLING_INTERVAL_MS indexer poll cadence (default 1000)
//   SYNC_DELAY_MS            Midnight parallel-sync confirmation delay (default 18000)
const POLLING_INTERVAL = Number(process.env.SYNC_POLLING_INTERVAL_MS ?? 1000);
const DELAY_MS = Number(process.env.SYNC_DELAY_MS ?? 18000);
// ~1 day at Preview's ~6s block time (86400/6 = 14400). Tune via SYNC_LOOKBACK_BLOCKS.
const LOOKBACK_BLOCKS = Number(process.env.SYNC_LOOKBACK_BLOCKS ?? 14400);

const mainSyncProtocolName = "mainNtp";

// ── Substrate RPC helpers (resolve the sync start height + its on-chain timestamp) ──
async function rpc<T>(method: string, params: unknown[]): Promise<T | undefined> {
  const res = await fetch(midnightNetworkConfig.node, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return ((await res.json()) as { result?: T })?.result;
}

// twox128("Timestamp") ++ twox128("Now") — the standard substrate Timestamp.Now storage key.
const TIMESTAMP_NOW_KEY = "0xf0c365c3cf59d671eb72da0e7a4113c49f1f0515f462cdcf84e0f1d6045dfcbb";

/** The ms timestamp of a block (reads Timestamp.Now at that block's state). */
async function blockTimestampMs(height: number): Promise<number> {
  const hash = await rpc<string>("chain_getBlockHash", [height]);
  if (!hash) throw new Error(`[config.preview] no block hash at height ${height}`);
  const raw = await rpc<string>("state_getStorage", [TIMESTAMP_NOW_KEY, hash]);
  if (!raw) throw new Error(`[config.preview] no Timestamp.Now at height ${height}`);
  // u64 little-endian → ms.
  const le = raw.replace(/^0x/, "");
  const be = (le.match(/../g) ?? []).reverse().join("");
  return Number(BigInt("0x" + be));
}

/**
 * Resolve the Midnight sync start height. Explicit `SYNC_START_BLOCK_HEIGHT` wins; otherwise
 * read the current chain tip (substrate `chain_getHeader`) and subtract the lookback so we
 * start ~1 day in the past. Fail loudly rather than silently syncing from block 1.
 */
async function resolveStartBlockHeight(): Promise<number> {
  const explicit = process.env.SYNC_START_BLOCK_HEIGHT;
  if (explicit && Number.isFinite(Number(explicit))) {
    return Math.max(1, Math.floor(Number(explicit)));
  }
  const header = await rpc<{ number?: string }>("chain_getHeader", []);
  const tip = parseInt(header?.number ?? "0x0", 16);
  if (Number.isFinite(tip) && tip > 0) {
    const start = Math.max(1, tip - LOOKBACK_BLOCKS);
    console.log(`[config.preview] chain tip ${tip}; starting sync at ${start} (lookback ${LOOKBACK_BLOCKS})`);
    return start;
  }
  throw new Error(
    "[config.preview] could not resolve the chain tip — set SYNC_START_BLOCK_HEIGHT explicitly (a height ~1 day in the past).",
  );
}

const START_BLOCK_HEIGHT = await resolveStartBlockHeight();

// CRITICAL: the NTP "main" clock correlates with the Midnight parallel sync BY TIMESTAMP — the
// main protocol only emits a block once Midnight has synced up to that block's time, and the
// USER migrations (campaign/tracked_contracts/… tables) run as part of processing the main
// protocol's first block. So the NTP startTime MUST equal the first synced Midnight block's
// timestamp; otherwise (e.g. "now") the main protocol stalls until Midnight catches up to now,
// the migrations never run, and every poller fails on missing relations.
let launchStartTime: number | undefined;
const dbConn = getConnection();
try {
  // Resume: reuse the persisted main-protocol page root timestamp if the DB already has one.
  const rows = await getPage.run({ protocol_name: mainSyncProtocolName }, dbConn);
  if (!rows.length) throw new Error("DB is empty");
  const { page, page_number } = rows[0];
  launchStartTime = (page as { root: number }).root - page_number * 1000;
} catch {
  // Fresh DB → anchor the NTP clock to the first synced Midnight block's on-chain timestamp.
  launchStartTime = await blockTimestampMs(START_BLOCK_HEIGHT);
  console.log(`[config.preview] NTP startTime anchored to block ${START_BLOCK_HEIGHT} @ ${new Date(launchStartTime).toISOString()}`);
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
          startBlockHeight: START_BLOCK_HEIGHT,
          pollingInterval: POLLING_INTERVAL,
          delayMs: DELAY_MS,
          indexer: midnightNetworkConfig.indexer,
          indexerWs: midnightNetworkConfig.indexerWS,
        }),
      )
  )
  .buildPrimitives((builder) => {
    // A boot contract (if PRESALE_CONTRACT_ADDRESS is set) is indexed per-block by the
    // PreorderState STM primitive. On Preview there is normally NO boot contract — user
    // deploys are picked up by the runtime poller (tracked_contracts). The nullifier
    // primitive always runs and, started a window back, gives recent spent-nullifier history.
    let b = builder;
    if (midnightContract) {
      const bootAddress = midnightContract.contractAddress;
      b = b.addPrimitive(
        (syncProtocols) => (syncProtocols as any).parallelMidnight,
        () => ({
          name: "PreorderState",
          type: PrimitiveTypeMidnightGeneric,
          startBlockHeight: START_BLOCK_HEIGHT,
          contractAddress: bootAddress,
          stateMachinePrefix: "preorder-state",
          contract: { ledger: PreorderContract.ledger },
          networkId: midnightNetworkConfig.id,
        }),
      );
    }
    return b.addPrimitive(
      (syncProtocols) => (syncProtocols as any).parallelMidnight,
      () => ({
        // Index every shielded nullifier spend on chain → spent_nullifiers, so the offer
        // validator can reject offers referencing an already-spent coin.
        name: "Midnight-Nullifier",
        type: PrimitiveTypeMidnightNullifier,
        startBlockHeight: START_BLOCK_HEIGHT,
        stateMachinePrefix: "midnight-nullifier",
        networkId: midnightNetworkConfig.id,
      }),
    );
  })
  .build();
