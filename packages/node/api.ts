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
// New offer queries via NAMESPACE: pgTyped generates them (`bun run build:pgtypes`) only
// AFTER migration 003 ships, and a missing NAMED import would crash the node at boot —
// before it can apply the very migration regen needs. A namespace member is just undefined
// until regen, so the node boots, applies 003, and works after regen + restart.
import * as db from "@midnight-preorder/database";
import { validateProvenOffer } from "@midnight-preorder/engine/core";
import { Buffer } from "node:buffer";

import { midnightContract } from "./env.ts";
import { midnightNetworkConfig } from "@effectstream/midnight-contracts/midnight-env";
import { eventBus, emitAppEvent } from "./event-bus.ts";
import { readCampaignFor, campaignUpsertParams } from "./contract-reader.ts";
import { startTrackedContractsPoller } from "./poller.ts";
import { startKnownRootsPoller } from "./known-roots.ts";

// Most routes are read-only; writes are the state machine (deterministic replay) plus a
// few validate→store POST endpoints (POST /api/contracts and the offer DA-ingestion
// endpoints below). The operator service builds + submits settlement transactions.
// The operator service the node launches to run the 90% settlement (POST /api/start).
const OPERATOR_BASE = process.env["OPERATOR_URL"] ?? "http://127.0.0.1:3340";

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
    if (!addr) throw new Error("No contract address (deploy or track a presale first)");
    const rows = await getCampaign.run({ contract_address: addr }, dbConn);
    return rows[0] ?? null;
  });

  // POST /api/contracts {address} — register a contract to track. Validates by
  // decoding its on-chain ledger via the indexer (readCampaignFor → null = invalid),
  // then persists it + upserts its campaign immediately; the poller keeps it fresh.
  // (Mirrors zswap-da's /api/zswap/submit validate→store→display shape.)
  server.post("/api/contracts", async (request: any, reply: any) => {
    const body = request?.body ?? {};
    const address = String(body.address ?? body.contractAddress ?? "").trim();
    if (!address) return reply.code(400).send({ error: "address required" });
    const c = await readCampaignFor(address);
    if (!c) {
      return reply.code(400).send({ error: "INVALID_CONTRACT", reason: "not a deployed ZSwapPresale contract" });
    }
    await insertTrackedContract.run({ contract_address: address, label: String(body.label ?? "") }, dbConn);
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
    if (!addr) throw new Error("No contract address (deploy the presale first)");
    return await getExchanges.run(
      { contract_address: addr, limit, offset },
      dbConn,
    );
  });

  // GET /api/midnight/config[?contract=<addr>] — public Midnight endpoints the browser
  // buyer flow needs, targetable at a specific tracked contract (defaults to boot).
  server.get("/api/midnight/config", async (request: any) => {
    const addr = (request?.query ?? {}).contract ?? midnightContract?.contractAddress;
    if (!addr) throw new Error("No contract address (deploy or track a presale first)");
    return {
      contractAddress: addr,
      indexerUri: midnightNetworkConfig.indexer,
      indexerWsUri: midnightNetworkConfig.indexerWS,
      proofServerUri: midnightNetworkConfig.proofServer,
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

  // ── DA ingestion: durable, validated POSTed buyer offers (replaces the operator's RAM) ──
  // POST /api/offers {tokens, provenTx(hex), buyerAddress?, contractAddress?} — the buyer
  // built + proved an unbalanced NIGHT→TOKENX offer in the browser. Validate it (crypto +
  // segment-0 deltas via the shared engine validator, then chain liveness against THIS
  // node's own spent_nullifiers/known_roots — no HTTP self-call) and store it. Mirrors the
  // existing POST /api/contracts validate→store shape.
  server.post("/api/offers", async (request: any, reply: any) => {
    const body = request?.body ?? {};
    const tokens = BigInt(body.tokens ?? 0);
    const provenHex = String(body.provenTx ?? "").replace(/^0x/i, "").toLowerCase();
    const buyerAddress = typeof body.buyerAddress === "string" ? body.buyerAddress : null;
    const contractAddr = String(body.contractAddress ?? "").trim() || midnightContract?.contractAddress;
    const kind: "buy" | "cancel" = body.kind === "cancel" ? "cancel" : "buy";
    if (tokens <= 0n) return reply.code(400).send({ error: "tokens must be > 0" });
    if (!/^[0-9a-f]+$/.test(provenHex) || provenHex.length < 2) return reply.code(400).send({ error: "provenTx (hex) required" });
    if (!contractAddr) return reply.code(400).send({ error: "no contract address (deploy or track a presale first)" });

    // Price is authoritative from the indexed campaign row (NOT trusted from the body).
    const camp = (await getCampaign.run({ contract_address: contractAddr }, dbConn))[0];
    if (!camp) return reply.code(400).send({ error: "unknown contract (not indexed)" });
    if (camp.status !== "open") return reply.code(409).send({ error: `sale status is ${camp.status} (not open)` });
    const night = BigInt(camp.price) * tokens;

    // Validate: deserialize + segment-0 deltas { NIGHT:+night, TOKENX:-tokens } + ZK wellFormed.
    let nullifiers: string[];
    let inputRoots: string[];
    try {
      ({ nullifiers, inputRoots } = validateProvenOffer(new Uint8Array(Buffer.from(provenHex, "hex")), tokens, night, contractAddr, kind));
    } catch (e: any) {
      return reply.code(400).send({ error: `invalid offer: ${e?.message ?? e}` });
    }

    // Chain liveness (in-process DB): every input coin unspent + its merkle root a known
    // recent chain root. The known-roots poller lags a few seconds, so retry briefly before
    // rejecting a freshly created root (mirrors the operator's old checkOfferLiveness).
    for (const n of nullifiers) {
      if ((await isNullifierSpent.run({ nullifier: n }, dbConn)).length > 0) {
        return reply.code(409).send({ error: `input coin already spent on chain (nullifier ${n.slice(0, 16)}…)` });
      }
    }
    for (const r of inputRoots) {
      const root = r.replace(/^0x/i, "").toLowerCase();
      let known = false;
      for (let i = 0; i < 6 && !known; i++) {
        known = (await isKnownRoot.run({ root }, dbConn)).length > 0;
        if (!known) await new Promise((res) => setTimeout(res, 2_000));
      }
      if (!known) return reply.code(409).send({ error: `input merkle root not a known recent chain root (${r.slice(0, 18)}…)` });
    }

    // [D]/[E] immediate settle: a cancel, or a buy that's already ungated (post-90% / gate-free),
    // is settled RIGHT AWAY by the operator instead of waiting for the 90% batch. We don't store it
    // in the pending table — the chain nullifier already prevents double-spend. Fire the operator
    // non-blocking; the buyer's wallet observes the result shortly after.
    const soldNow = BigInt(camp.tokens_sold ?? 0);
    const t90 = BigInt(camp.threshold90 ?? 0);
    const ungated = t90 <= 0n || soldNow >= t90;
    if (kind === "cancel" || ungated) {
      fetch(`${OPERATOR_BASE}/api/settle-offer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, provenTx: provenHex, tokens: tokens.toString(), night: night.toString(), buyerAddress, contractAddress: contractAddr }),
      })
        .then(async (res: any) => {
          if (!res.ok) console.warn(`[PRESALE] operator /api/settle-offer ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
        })
        .catch((e: any) => console.warn(`[PRESALE] operator /api/settle-offer unreachable (${e?.message ?? e})`));
      emitAppEvent({ type: "offer_accepted", contractAddress: contractAddr, offerId: `${kind}-immediate`, tokens: tokens.toString(), night: night.toString() });
      console.log(`[PRESALE] ${kind} offer → immediate settle (${kind === "cancel" ? "cancel" : "ungated buy"}) for ${contractAddr.slice(0, 12)}…`);
      return { settling: true, kind, tokens: tokens.toString(), night: night.toString() };
    }

    // Gated buy (pre-90%): store + accumulate toward the 90% batch.
    // Insert the offer, then its nullifiers. The offer_nullifiers PK is the chain-wide dedup:
    // a coin already backing a pending offer returns 0 rows → undo (cascade) + reject.
    const id = "off_" + crypto.randomUUID();
    await db.insertOffer.run({ id, contract_address: contractAddr, tokens: tokens.toString(), night: night.toString(), proven_tx: provenHex, buyer_address: buyerAddress }, dbConn);
    for (const n of nullifiers) {
      const ins = await db.insertOfferNullifier.run({ nullifier: n, offer_id: id }, dbConn);
      if (ins.length === 0) {
        await db.deleteOffer.run({ id }, dbConn);
        return reply.code(409).send({ error: `duplicate offer — nullifier already accumulated (${n.slice(0, 16)}…)` });
      }
    }
    emitAppEvent({ type: "offer_accepted", contractAddress: contractAddr, offerId: id, tokens: tokens.toString(), night: night.toString() });
    // 90% trigger: if committed ZSwaps just crossed the [90%, 100%] band, durably mark the
    // batch started + launch the operator (non-blocking on the settlement). See maybeStartBatch.
    await maybeStartBatch(contractAddr, camp).catch((e) => console.warn("[PRESALE] batch trigger error:", e));
    return { offerId: id, tokens: tokens.toString(), night: night.toString() };
  });

  // ── 90% batch trigger ───────────────────────────────────────────────────────
  // When committed ZSwaps cross the [90%, 100%] band, durably mark the batch started (atomic
  // once-guard via batch_state) and launch the operator's POST /api/start. Non-blocking on the
  // (long) settlement; if the launch fails we clear batch_state so a later POST retries.
  async function maybeStartBatch(contractAddr: string, camp: any): Promise<void> {
    const threshold90 = BigInt(camp.threshold90 ?? 0);
    if (threshold90 <= 0n) return; // gate-free sale — buyers self-serve, no 90% batch
    const target = BigInt(camp.target_tokens ?? 0);
    const sold = BigInt(camp.tokens_sold ?? 0);
    const pend = await db.getPendingOffers.run({ contract_address: contractAddr }, dbConn);
    const committed = pend.reduce((a: bigint, o: any) => a + BigInt(o.tokens), 0n);
    const total = sold + committed; // committed + already-sold, toward target
    if (total < threshold90 || total > target) return; // not in the [90%, 100%] band
    const marked = await db.markBatchStarted.run({ contract_address: contractAddr }, dbConn);
    if (marked.length === 0) return; // already started — durable once-guard
    console.log(`[PRESALE] batch start: committed ${committed} + sold ${sold} in [${threshold90}, ${target}] — launching operator for ${contractAddr.slice(0, 12)}…`);
    // Launch the operator's start command; don't block the POST response on the settlement.
    fetch(`${OPERATOR_BASE}/api/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contractAddress: contractAddr }),
    })
      .then(async (res: any) => {
        if (!res.ok) {
          const t = await res.text().catch(() => "");
          console.warn(`[PRESALE] operator /api/start ${res.status}: ${t.slice(0, 200)} — clearing batch_state for retry`);
          await db.deleteBatchState.run({ contract_address: contractAddr }, dbConn).catch(() => {});
        }
      })
      .catch(async (e: any) => {
        console.warn(`[PRESALE] operator /api/start unreachable (${e?.message ?? e}) — clearing batch_state for retry`);
        await db.deleteBatchState.run({ contract_address: contractAddr }, dbConn).catch(() => {});
      });
  }

  // GET /api/offers/pending[?contract=] — pending offers for the operator batcher to merge.
  server.get("/api/offers/pending", async (request: any) => {
    const addr = (request?.query ?? {}).contract ?? midnightContract?.contractAddress;
    if (!addr) throw new Error("No contract address (deploy or track a presale first)");
    const rows = await db.getPendingOffers.run({ contract_address: addr }, dbConn);
    return rows.map((r: any) => ({
      id: r.id,
      tokens: r.tokens,
      night: r.night,
      provenTx: r.proven_tx,
      buyerAddress: r.buyer_address,
      createdAt: r.created_at,
    }));
  });

  // POST /api/offers/settle {ids[]} — the operator marks offers settled after a batch lands.
  // Settle = hard DELETE (consistent with the reap); both are idempotent (0 rows = no-op).
  server.post("/api/offers/settle", async (request: any, reply: any) => {
    const ids: string[] = Array.isArray(request?.body?.ids) ? request.body.ids : [];
    if (!ids.length) return reply.code(400).send({ error: "ids[] required" });
    const settled: string[] = [];
    for (const id of ids) {
      if ((await db.deleteOffer.run({ id }, dbConn)).length > 0) settled.push(id);
    }
    if (settled.length) emitAppEvent({ type: "offers_settled", offerIds: settled });
    return { settled };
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
