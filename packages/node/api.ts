import type { StartConfigApiRouter } from "@effectstream/runtime";

import {
  getCampaign,
  getCampaigns,
  getSettlements,
} from "@midnight-preorder/database";

import { midnightContract } from "./env.ts";
import { midnightNetworkConfig } from "@effectstream/midnight-contracts/midnight-env";
import { eventBus } from "./event-bus.ts";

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

  // GET /api/campaign — the campaign for the deployed contract (current progress).
  server.get("/api/campaign", async () => {
    if (!midnightContract) throw new Error("Midnight contract metadata is not available");
    const rows = await getCampaign.run(
      { contract_address: midnightContract.contractAddress },
      dbConn,
    );
    return rows[0] ?? null;
  });

  // GET /api/settlements — batch-settlement history (the "X blocks to complete N").
  server.get("/api/settlements", async (request: any) => {
    const query = request?.query ?? {};
    let limit = Number.parseInt((query as any).limit ?? "", 10);
    if (!Number.isFinite(limit) || limit <= 0) limit = 100;
    if (limit > 500) limit = 500;
    let offset = Number.parseInt((query as any).offset ?? "", 10);
    if (!Number.isFinite(offset) || offset < 0) offset = 0;

    const addr = (query as any).contract ?? midnightContract?.contractAddress;
    if (!addr) throw new Error("No contract address (deploy the campaign first)");
    return await getSettlements.run(
      { contract_address: addr, limit, offset },
      dbConn,
    );
  });

  // GET /api/midnight/config — public Midnight endpoints the browser buyer flow needs.
  server.get("/api/midnight/config", async () => {
    if (!midnightContract) throw new Error("Midnight contract metadata is not available");
    return {
      contractAddress: midnightContract.contractAddress,
      indexerUri: midnightNetworkConfig.indexer,
      indexerWsUri: midnightNetworkConfig.indexerWS,
      proofServerUri: midnightNetworkConfig.proofServer,
      networkId: midnightNetworkConfig.id,
    };
  });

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
