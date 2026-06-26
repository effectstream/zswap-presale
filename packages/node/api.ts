import type { StartConfigApiRouter } from "@effectstream/runtime";

import {
  getCampaign,
  getCampaigns,
  getExchanges,
  upsertCampaign,
  insertTrackedContract,
  isNullifierSpent,
  isKnownRoot,
} from "@midnight-preorder/database";

import { midnightContract } from "./env.ts";
import { midnightNetworkConfig } from "@effectstream/midnight-contracts/midnight-env";
import { eventBus, emitAppEvent } from "./event-bus.ts";
import { readCampaignFor, campaignUpsertParams } from "./contract-reader.ts";
import { startTrackedContractsPoller } from "./poller.ts";
import { startKnownRootsPoller } from "./known-roots.ts";

// All routes are GET-only — every write to the DB happens in the state machine
// (deterministic replay). The owner/operator service (packages/batcher) is what
// submits settlement transactions.
export const apiRouter: StartConfigApiRouter = async function (
  server: any,
  dbConn: any,
): Promise<void> {
  // GET /api/campaigns — all campaigns this node has indexed.
  server.get("/api/campaigns", async () => {
    return await getCampaigns.run(undefined, dbConn);
  });

  // GET /api/campaign[?contract=<addr>] — one campaign (defaults to the boot contract).
  server.get("/api/campaign", async (request: any) => {
    const addr = (request?.query ?? {}).contract ?? midnightContract?.contractAddress;
    // No contract deployed yet → surface an empty campaign (null), not an error. The
    // dashboard polls this to stay live; a 500 here would read as "backend down".
    if (!addr) return null;
    const rows = await getCampaign.run({ contract_address: addr }, dbConn);
    return rows[0] ?? null;
  });

  // POST /api/contracts {address, wallet?} — register a contract to track. Validates by
  // decoding its on-chain ledger via the indexer (readCampaignFor → null = invalid),
  // then persists it + upserts its campaign immediately; the poller keeps it fresh.
  // `wallet` (the connected browser wallet that deployed it) is stored as the deployer so
  // the UI can show a "presales you deployed" section. (Mirrors zswap-da's validate→store shape.)
  server.post("/api/contracts", async (request: any, reply: any) => {
    const body = request?.body ?? {};
    const address = String(body.address ?? body.contractAddress ?? "").trim();
    if (!address) return reply.code(400).send({ error: "address required" });
    // The deployer wallet is required — every tracked presale must record who deployed it
    // (powers "Presales you deployed"). Reject an empty/missing wallet rather than store "".
    const deployer = String(body.wallet ?? body.deployer ?? "").trim();
    if (!deployer) {
      return reply.code(400).send({ error: "WALLET_REQUIRED", reason: "a deployer wallet address is required" });
    }
    const c = await readCampaignFor(address);
    if (!c) {
      return reply.code(400).send({ error: "INVALID_CONTRACT", reason: "not a deployed ZSwapPresale contract" });
    }
    await insertTrackedContract.run({ contract_address: address, label: String(body.label ?? ""), deployer }, dbConn);
    await upsertCampaign.run(campaignUpsertParams(address, c), dbConn);
    emitAppEvent({ type: "contract_tracked", contractAddress: address });
    const rows = await getCampaign.run({ contract_address: address }, dbConn);
    return rows[0] ?? null;
  });

  // GET /api/exchanges — batch-exchange history (the "X blocks to sell N TOKENX").
  server.get("/api/exchanges", async (request: any) => {
    const query = request?.query ?? {};
    let limit = Number.parseInt((query as any).limit ?? "", 10);
    if (!Number.isFinite(limit) || limit <= 0) limit = 100;
    if (limit > 500) limit = 500;
    let offset = Number.parseInt((query as any).offset ?? "", 10);
    if (!Number.isFinite(offset) || offset < 0) offset = 0;

    const addr = (query as any).contract ?? midnightContract?.contractAddress;
    if (!addr) return []; // no contract yet → empty history
    return await getExchanges.run(
      { contract_address: addr, limit, offset },
      dbConn,
    );
  });

  // GET /api/midnight/config[?contract=<addr>] — public Midnight endpoints the browser
  // buyer flow needs, targetable at a specific tracked contract (defaults to boot).
  server.get("/api/midnight/config", async (request: any) => {
    // The network endpoints don't need a contract; only the buy flow (which always passes a
    // specific ?contract=) needs contractAddress. Return null when none so the wallet-connect
    // UI can still learn the network with no presale deployed.
    const addr = (request?.query ?? {}).contract ?? midnightContract?.contractAddress ?? null;
    return {
      contractAddress: addr,
      indexerUri: midnightNetworkConfig.indexer,
      indexerWsUri: midnightNetworkConfig.indexerWS,
      proofServerUri: midnightNetworkConfig.proofServer,
      // The substrate node RPC — the built-in browser wallet needs it to sync + operate
      // (the buyer's own facade). On real networks this is the public RPC.
      nodeUri: midnightNetworkConfig.node,
      networkId: midnightNetworkConfig.id,
    };
  });

  // ── Phase 4B liveness lookups (the offer validator queries these) ──
  // GET /api/liveness/nullifier?n=<hex> — is this shielded nullifier already spent on chain?
  server.get("/api/liveness/nullifier", async (request: any) => {
    const n = String((request?.query ?? {}).n ?? "").replace(/^0x/i, "").toLowerCase();
    if (!n) return { spent: false };
    const rows = await isNullifierSpent.run({ nullifier: n }, dbConn);
    return { spent: rows.length > 0 };
  });

  // GET /api/liveness/root?root=<hex> — is this merkle root a known recent chain root?
  server.get("/api/liveness/root", async (request: any) => {
    const root = String((request?.query ?? {}).root ?? "").replace(/^0x/i, "").toLowerCase();
    if (!root) return { known: false };
    const rows = await isKnownRoot.run({ root }, dbConn);
    return { known: rows.length > 0 };
  });

  // Refresh user-tracked contracts on an interval (the boot contract uses the STM).
  startTrackedContractsPoller(dbConn);
  // Maintain the windowed known_roots set from the indexer (Phase 4B root-known liveness).
  startKnownRootsPoller(dbConn);

  // GET /api/events — SSE stream of settlement/campaign lifecycle events.
  server.get("/api/events", async (request: any, reply: any) => {
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
      "Access-Control-Allow-Origin": "*",
    });

    const send = (data: object) => {
      try {
        reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
      } catch { /* client disconnected */ }
    };
    send({ type: "connected", timestamp: Date.now() });

    const listener = (event: object) => send({ ...event, timestamp: Date.now() });
    eventBus.on("app_event", listener);

    const heartbeat = setInterval(() => {
      try { reply.raw.write(": heartbeat\n\n"); } catch { /* noop */ }
    }, 30_000);

    request.raw.on("close", () => {
      eventBus.off("app_event", listener);
      clearInterval(heartbeat);
    });

    await new Promise(() => {});
  });
};
