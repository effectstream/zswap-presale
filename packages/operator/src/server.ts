/**
 * server.ts — Fastify HTTP server for the midnight-preorder test harness.
 *
 * Drives the full preorder lifecycle (deploy → fund wallets → build offers →
 * settle → redeem) for many wallets against the live Midnight stack, reusing the
 * proven gate.ts mechanism (see src/midnight.ts). CORS-enabled JSON API on :3340.
 *
 * Run:  bun run packages/harness/server.ts   (or `bun run dev` from packages/harness)
 */

import "@midnight-ntwrk/onchain-runtime-v3"; // WASM init (must precede SDK use)
process.env.MIDNIGHT_STORAGE_PASSWORD ??= "YourPasswordMy1!";

// graphql-ws rejects a benign {type:'close'} promise when a subscription socket
// closes normally; in Bun an unhandled rejection crashes the process. Swallow only
// those so wallet teardown noise can't kill the server (copied from gate.ts).
process.on("unhandledRejection", (reason: unknown) => {
  if (reason && typeof reason === "object" && "type" in reason && (reason as any).type === "close") return;
  console.error("Unhandled rejection:", reason);
});

import Fastify from "fastify";
import { randomUUID } from "node:crypto";

import { insertOffer, insertOfferNullifier, deleteOffer, getPendingOffers, getBatchState } from "@midnight-preorder/database";

import { store } from "./store.ts";
import { getDb } from "./db.ts";
import { bus, emit } from "./events.ts";
import {
  readContractAddress,
  bigintJson,
  decodeNodeRejection,
  readOnChainCampaign,
  walletSyncSnapshot,
  derivePresaleSecrets,
  fundShielded,
  waitForShieldedAmount,
  buildWallet,
  stopWallet,
  NIGHT_COLOR,
} from "./midnight.ts";
import { buildState } from "./state.ts";
import {
  getMaster,
  getMasterProviders,
  createBuyers,
  fundBuyer,
  createAndFundBuyers,
  initFunderPool,
} from "./wallet-manager.ts";
import { buildOffers } from "./offer-builder.ts";
import { exchangeAll, autoBatchIfReady } from "./exchange.ts";
import { validatePostedOffer, checkOfferLiveness } from "./real-buyer.ts";
import { cancelAll } from "./cancel.ts";
import { withdraw } from "./withdraw.ts";
import { redeploy } from "./deploy.ts";
import { tokenswapConfig, provisionDustForSeed, getTokenswapAddress } from "./tokenswap.ts";

const PORT = Number(process.env.PORT ?? 3340);

// JSON serializer that survives bigints anywhere in the payload.
function send(reply: any, code: number, payload: unknown): void {
  reply.code(code).header("content-type", "application/json; charset=utf-8").send(bigintJson(payload));
}

// Serialize all mutating long-ops (deploy/fund/settle/redeem) — they share the
// master wallet's coin selection, which races the chain if run concurrently
// (stale view → apparent double-spend → node rejection). Reads (/api/state,
// /api/events, /api/wallets create) are NOT gated.
let chain: Promise<unknown> = Promise.resolve();
function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  // keep the chain alive even if a step rejects
  chain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

const app = Fastify({
  logger: false,
  // Long ops (fund/settle/redeem) hold the request open while proving + syncing.
  requestTimeout: 0,
  bodyLimit: 5 * 1024 * 1024,
});

// ── CORS (manual; no plugin dependency) ──
app.addHook("onRequest", async (req, reply) => {
  reply.header("access-control-allow-origin", "*");
  reply.header("access-control-allow-methods", "GET,POST,OPTIONS");
  reply.header("access-control-allow-headers", "content-type");
  if (req.method === "OPTIONS") {
    reply.code(204).send();
  }
});

// ────────────────────────────────────────────────────────────────────────────
// GET /api/state — fast snapshot (cached + fresh on-chain campaign)
// ────────────────────────────────────────────────────────────────────────────
app.get("/api/state", async (req, reply) => {
  const refresh = (req.query as any)?.refresh !== "false";
  const state = await buildState(refresh);
  send(reply, 200, state);
});

// ────────────────────────────────────────────────────────────────────────────
// GET /api/status — operator health/readiness (read-only; never triggers a build).
// Reports: network, the loaded contract + whether its campaign reads on-chain, whether the
// gated secrets are present, master-wallet sync (shielded/unshielded/dust) + dust balance,
// funder-pool readiness, and the pending-offer accumulation. Lets you SEE state vs grep logs.
// ────────────────────────────────────────────────────────────────────────────
app.get("/api/status", async (_req, reply) => {
  const networkId = process.env.MIDNIGHT_NETWORK_ID || "undeployed";
  const contractAddress = store.contractAddress || null;
  const secretsPresent = !!store.secrets;
  const masterBuilt = !!store.master;
  // Pending = in-memory SIM offers + durable POSTed offers (node DB) — count both so /status reflects
  // offers that survive an operator restart, and read the durable batch_state guard.
  const simPending = [...store.offers.values()].filter((o) => o.status === "pending" && !o.provenTx);
  let dbPendingRows: any[] = [];
  let batchStarted = store.autoBatchFired;
  try {
    const db = getDb();
    if (contractAddress) {
      dbPendingRows = await getPendingOffers.run({ contract_address: contractAddress }, db);
      batchStarted = batchStarted || (await getBatchState.run({ contract_address: contractAddress }, db)).length > 0;
    }
  } catch {
    /* DB unreachable → report SIM-only counts */
  }
  const pendingCount = simPending.length + dbPendingRows.length;
  const pendingTokens =
    simPending.reduce((a, o) => a + (o.tokens ?? 0n), 0n) + dbPendingRows.reduce((a, r) => a + BigInt(r.tokens), 0n);

  // Master wallet sync snapshot — only if already built (do NOT trigger a build from /status).
  let wallet: Record<string, unknown> = { built: masterBuilt };
  if (store.master) {
    try {
      const snap = await walletSyncSnapshot(store.master.handle.result.wallet);
      wallet = { built: true, ...snap, dustBalance: snap.dustBalance.toString(), synced: snap.shielded && snap.unshielded && snap.dust };
    } catch (e) {
      wallet = { built: true, error: e instanceof Error ? e.message : String(e) };
    }
  }

  // Is the loaded contract's campaign readable on-chain? (reuses the cached master providers.)
  let campaignReadable = false;
  let campaign: Record<string, unknown> | null = null;
  if (contractAddress && store.master) {
    try {
      const providers = await getMasterProviders();
      const c = await readOnChainCampaign(providers, contractAddress);
      campaignReadable = !!c;
      if (c) campaign = { price: c.price, scale: c.scale, tokensSold: c.tokensSold, threshold90: c.threshold90, status: c.status, tokenName: c.tokenName, tokenSymbol: c.tokenSymbol };
    } catch (e) {
      campaign = { error: e instanceof Error ? e.message : String(e) };
    }
  }

  emit(
    "status",
    `status net=${networkId} contract=${contractAddress ? contractAddress.slice(0, 12) + "…" : "none"} campaignReadable=${campaignReadable} secrets=${secretsPresent} masterDust=${(wallet as any).dust ?? "?"}`,
  );
  send(reply, 200, {
    ok: masterBuilt && campaignReadable && secretsPresent,
    networkId,
    contractAddress,
    campaignReadable,
    campaign,
    secretsPresent,
    tokenswapAddress: store.tokenswapAddress || null,
    funderPoolReady: store.funderPoolReady,
    pendingOffers: pendingCount,
    pendingTokens: pendingTokens.toString(),
    autoBatchFired: batchStarted,
    wallet,
  });
});

// ────────────────────────────────────────────────────────────────────────────
// GET /api/events — SSE progress stream
// ────────────────────────────────────────────────────────────────────────────
app.get("/api/events", (req, reply) => {
  reply.raw.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "access-control-allow-origin": "*",
  });
  reply.raw.write(`event: ready\ndata: ${JSON.stringify({ type: "ready", msg: "connected" })}\n\n`);

  const unsub = bus.subscribe((e) => {
    try {
      reply.raw.write(`data: ${bigintJson(e)}\n\n`);
    } catch {
      /* client gone */
    }
  });

  // keep-alive ping
  const ping = setInterval(() => {
    try {
      reply.raw.write(`: ping\n\n`);
    } catch {
      /* ignore */
    }
  }, 15_000);

  req.raw.on("close", () => {
    clearInterval(ping);
    unsub();
  });
});

// ────────────────────────────────────────────────────────────────────────────
// POST /api/deploy {price?, target?, nightReleased?, tokenName?, tokenSymbol?} — redeploy a fresh presale
// ────────────────────────────────────────────────────────────────────────────
app.post("/api/deploy", async (req, reply) => {
  const body = (req.body as any) ?? {};
  const price = body.price !== undefined ? BigInt(body.price) : undefined;
  const target = body.target !== undefined ? BigInt(body.target) : undefined;
  // Optional base-unit threshold90 override (e.g. 0 = gate-free); defaults to 90% of N.
  const threshold90 = body.threshold90 !== undefined ? BigInt(body.threshold90) : undefined;
  const nightReleased = typeof body.nightReleased === "boolean" ? body.nightReleased : undefined;
  const tokenName = typeof body.tokenName === "string" ? body.tokenName : undefined;
  const tokenSymbol = typeof body.tokenSymbol === "string" ? body.tokenSymbol : undefined;
  try {
    const result = await serialize(async () => {
      const r = await redeploy({ price, target, threshold90, nightReleased, tokenName, tokenSymbol });
      // warm the master + campaign cache for the new address
      await getMaster();
      await buildState(true);
      return r;
    });
    send(reply, 200, result);
  } catch (e) {
    handleError(reply, e, "deploy");
  }
});

// ────────────────────────────────────────────────────────────────────────────
// GET /api/tokenswap/config — the TOKENX faucet/swap contract address + network.
// Deploys the singleton on first hit. The four ops (mint/shield/unshield) are built
// + proven in the browser wallet and submitted via the balancer (DUST paid for them).
// ────────────────────────────────────────────────────────────────────────────
app.get("/api/tokenswap/config", async (_req, reply) => {
  try {
    const cfg = await serialize(() => tokenswapConfig());
    send(reply, 200, cfg);
  } catch (e) {
    handleError(reply, e, "tokenswap-config");
  }
});

// POST /api/tokenswap/provision-dust {seed} — give the seed's wallet DUST so it can
// SELF-SUBMIT the shield deposit (unshielded spend). Blocks through the dust bootstrap.
app.post("/api/tokenswap/provision-dust", async (req, reply) => {
  const seed = String((req.body as any)?.seed ?? "").trim();
  if (!/^[0-9a-fA-F]{64}$/.test(seed)) return send(reply, 400, { error: "seed must be 64 hex chars" });
  try {
    const result = await serialize(() => provisionDustForSeed(seed));
    send(reply, 200, result);
  } catch (e) {
    handleError(reply, e, "tokenswap-provision-dust");
  }
});

// ────────────────────────────────────────────────────────────────────────────
// POST /api/wallets {count?, label?} — create buyer wallets (no funding)
// ────────────────────────────────────────────────────────────────────────────
app.post("/api/wallets", async (req, reply) => {
  const body = (req.body as any) ?? {};
  const count = Number(body.count ?? 1);
  const label = body.label ?? "buyer";
  try {
    const created = await createBuyers(count, label);
    send(reply, 200, {
      wallets: created.map((w) => ({ id: w.id, label: w.label, shieldedAddress: w.shieldedAddress })),
    });
  } catch (e) {
    handleError(reply, e, "wallets");
  }
});

// ────────────────────────────────────────────────────────────────────────────
// POST /api/wallets/:id/fund {night} — fund a single buyer
// ────────────────────────────────────────────────────────────────────────────
app.post("/api/wallets/:id/fund", async (req, reply) => {
  const id = (req.params as any).id;
  const body = (req.body as any) ?? {};
  const night = BigInt(body.night);
  const rec = store.walletById(id);
  if (!rec) return send(reply, 404, { error: `no wallet ${id}` });
  try {
    await serialize(() => fundBuyer(rec, night));
    send(reply, 200, { id: rec.id, fundedNight: rec.fundedNight, night });
  } catch (e) {
    handleError(reply, e, "fund");
  }
});

// ────────────────────────────────────────────────────────────────────────────
// POST /api/wallets/batch {count, minTickets, maxTickets} — create + fund N buyers
// ────────────────────────────────────────────────────────────────────────────
app.post("/api/wallets/batch", async (req, reply) => {
  const body = (req.body as any) ?? {};
  const count = Number(body.count ?? 1);
  const minTickets = Number(body.minTickets ?? 1);
  const maxTickets = Number(body.maxTickets ?? minTickets);
  try {
    const providers = await getMasterProviders();
    const created = await serialize(async () => {
      const campaign = await readOnChainCampaign(providers, store.contractAddress);
      if (!campaign) throw new Error("could not read on-chain campaign (is the contract deployed?)");
      return createAndFundBuyers(count, minTickets, maxTickets, campaign.price, campaign.scale);
    });
    send(reply, 200, {
      wallets: created.map((w) => ({ id: w.id, label: w.label, tokens: w.tokens, night: w.fundedNight })),
    });
  } catch (e) {
    handleError(reply, e, "wallets/batch");
  }
});

// ────────────────────────────────────────────────────────────────────────────
// POST /api/fund-address {shieldedAddress, night} — fund an ARBITRARY shielded
// address from the master with one exact coin. Lets a real browser wallet (created
// via @effectstream/wallets) acquire the exact NIGHT coin a client-side exchange
// needs. (Operator/test convenience — on mainnet buyers already hold NIGHT.)
// ────────────────────────────────────────────────────────────────────────────
app.post("/api/fund-address", async (req, reply) => {
  const body = (req.body as any) ?? {};
  const shieldedAddress = String(body.shieldedAddress ?? "");
  const night = BigInt(body.night ?? 0);
  if (!shieldedAddress) return send(reply, 400, { error: "shieldedAddress required" });
  if (night <= 0n) return send(reply, 400, { error: "night must be > 0" });
  try {
    await serialize(async () => {
      const master = await getMaster();
      await waitForShieldedAmount(master.handle.result.wallet, NIGHT_COLOR, night, 600_000, (bal) =>
        emit("fund", `master NIGHT balance=${bal} (need >= ${night})`),
      );
      await fundShielded(master.handle.result, shieldedAddress, night, (m) => emit("fund", m));
    });
    send(reply, 200, { shieldedAddress, night });
  } catch (e) {
    handleError(reply, e, "fund-address");
  }
});

// ────────────────────────────────────────────────────────────────────────────
// POST /api/fund-seed {seed, night} — the undeployed dev faucet. The browser owns a
// persistent seed; the operator derives its shielded address (from the seed) and
// funds it with EXACTLY `night` NIGHT (one coin) so the buyer's in-browser exchange
// has the exact coin to spend. Reuses the proven object-based funding path (a string
// shielded address can't be funded — see /api/fund-address). On real networks buyers
// fund their own wallet via the public faucet (the Faucet tab) instead.
// ────────────────────────────────────────────────────────────────────────────
app.post("/api/fund-seed", async (req, reply) => {
  const body = (req.body as any) ?? {};
  const seed = String(body.seed ?? "").trim();
  const night = BigInt(body.night ?? 0);
  if (!/^[0-9a-fA-F]{64}$/.test(seed)) return send(reply, 400, { error: "seed must be 64 hex chars" });
  if (night <= 0n) return send(reply, 400, { error: "night must be > 0" });
  try {
    const result = await serialize(async () => {
      const master = await getMaster();
      // Derive the buyer's ShieldedAddress object from its seed (deterministic).
      const buyer = await buildWallet(seed);
      try {
        await waitForShieldedAmount(master.handle.result.wallet, NIGHT_COLOR, night, 600_000, (bal) =>
          emit("fund", `master NIGHT balance=${bal} (need >= ${night})`),
        );
        await fundShielded(master.handle.result, buyer.shieldedAddress, night, (m) => emit("fund", m));
        return { shieldedAddress: buyer.shieldedAddressString, night };
      } finally {
        await stopWallet(buyer);
      }
    });
    send(reply, 200, result);
  } catch (e) {
    handleError(reply, e, "fund-seed");
  }
});

// ────────────────────────────────────────────────────────────────────────────
// POST /api/buyer-seed {night} — create + fund a buyer wallet, return its SEED so a
// real browser wallet (@effectstream/wallets MidnightLocal) can adopt the same
// funded identity. Sidesteps shielded-address serialization (the SDK funds to an
// address OBJECT, not a string). Operator/test convenience — on mainnet buyers
// already hold NIGHT and bring their own wallet.
// ────────────────────────────────────────────────────────────────────────────
app.post("/api/buyer-seed", async (req, reply) => {
  const body = (req.body as any) ?? {};
  const night = BigInt(body.night ?? 0);
  if (night <= 0n) return send(reply, 400, { error: "night must be > 0" });
  try {
    const result = await serialize(async () => {
      const [rec] = await createBuyers(1, "browser-buyer");
      await fundBuyer(rec, night);
      return { seed: rec.seed, walletId: rec.id, shieldedAddress: rec.shieldedAddress, night };
    });
    send(reply, 200, result);
  } catch (e) {
    handleError(reply, e, "buyer-seed");
  }
});

// ────────────────────────────────────────────────────────────────────────────
// POST /api/offers/build {walletIds?} — build pending exchange offers
// ────────────────────────────────────────────────────────────────────────────
app.post("/api/offers/build", async (req, reply) => {
  const body = (req.body as any) ?? {};
  const walletIds: string[] | undefined = body.walletIds;
  try {
    const offers = await buildOffers(walletIds);
    send(reply, 200, { offers });
    // Lifecycle D: if the accumulated pending offers now reach 90%, auto-run the batch
    // series in the BACKGROUND (serialized so it can't race the master wallet's coins).
    // The manual /api/exchange stays as an operator override. Progress streams over SSE.
    serialize(() => autoBatchIfReady()).catch((e) =>
      emit("error", `auto-batch failed: ${e instanceof Error ? e.message : e}`),
    );
  } catch (e) {
    handleError(reply, e, "offers/build");
  }
});

// ────────────────────────────────────────────────────────────────────────────
// POST /api/offers {tokens, provenTx (hex), buyerAddress?} — a REAL buyer POSTs the
// PROVEN, serialized ("unbound") offer they built + proved client-side. The operator
// validates (deserialize + price + segment-0 deltas; full proof verification deferred)
// and ACCUMULATES it as a pending exchange offer carrying the proven bytes. Crossing
// 90% auto-fires the batch (the operator merges the proven offers into the gated call).
// ────────────────────────────────────────────────────────────────────────────
app.post("/api/offers", async (req, reply) => {
  const body = (req.body as any) ?? {};
  const tokens = BigInt(body.tokens ?? 0);
  const provenHex = String(body.provenTx ?? "").replace(/^0x/, "");
  const buyerAddress = typeof body.buyerAddress === "string" ? body.buyerAddress : undefined;
  if (tokens <= 0n) return send(reply, 400, { error: "tokens must be > 0" });
  if (!/^[0-9a-fA-F]+$/.test(provenHex) || provenHex.length < 2) {
    return send(reply, 400, { error: "provenTx (hex) required" });
  }
  try {
    const providers = await getMasterProviders();
    const campaign = await readOnChainCampaign(providers, store.contractAddress);
    if (!campaign) throw new Error("could not read on-chain campaign");
    if (campaign.status !== 0) throw new Error(`sale status is ${campaign.status} (not open)`);
    // The USDMx color (used by validatePostedOffer) derives from the tokenswap address, which is
    // in-memory and empty after a restart. Resolve it lazily (reads the on-chain/persisted tokenswap)
    // rather than feeding an empty string to rawTokenType (→ the cryptic "failed to fill whole buffer").
    if (!store.tokenswapAddress) store.tokenswapAddress = await getTokenswapAddress();
    const night = (campaign.price * tokens) / campaign.scale; // price is per full token; tokens are base units
    const provenTx = new Uint8Array(Buffer.from(provenHex, "hex"));
    // Validate (deserialize + price + deltas + wellFormed crypto), dedup the offer's
    // nullifiers (no double-POSTing the same coin), then chain liveness (the coin is
    // unspent on chain + its merkle root is a known recent chain root). Together: an
    // accumulated offer is provably settle-able, so the 90% trigger is trustworthy.
    const { nullifiers, inputRoots } = validatePostedOffer(provenTx, tokens, night, store.contractAddress);
    await checkOfferLiveness(nullifiers, inputRoots);

    // Durable store: insert the offer + its nullifiers into the node's Postgres (survives an operator
    // restart; the node reaps it if a coin is spent). The offer_nullifiers PRIMARY KEY is the chain-wide
    // double-spend dedup — a conflicting nullifier means the same coin already backs a pending offer.
    const db = getDb();
    const id = `off_${randomUUID()}`;
    await insertOffer.run(
      { id, contract_address: store.contractAddress, tokens: tokens.toString(), night: night.toString(),
        proven_tx: provenHex, buyer_address: buyerAddress ?? null, kind: "exchange" },
      db,
    );
    for (const n of nullifiers) {
      const ins = await insertOfferNullifier.run({ nullifier: n, offer_id: id }, db);
      if (!ins.length) {
        await deleteOffer.run({ id }, db).catch(() => {});
        return send(reply, 409, { error: `duplicate offer — nullifier already accumulated: ${n.slice(0, 16)}…` });
      }
    }
    emit("offer", `accepted POSTed buyer offer ${id} (${tokens} TOKENX, ${night} USDMx)${buyerAddress ? ` from ${buyerAddress.slice(0, 16)}…` : ""}`, { offerId: id });
    send(reply, 200, { offerId: id, tokens, night });

    // Auto-batch (lifecycle D): the accumulation may now cross 90% → run the batch series.
    serialize(() => autoBatchIfReady()).catch((e) =>
      emit("error", `auto-batch failed: ${e instanceof Error ? e.message : e}`),
    );
  } catch (e) {
    handleError(reply, e, "offers");
  }
});

// ────────────────────────────────────────────────────────────────────────────
// POST /api/exchange {walletIds?} — exchange all pending offers in batches <=16
// ────────────────────────────────────────────────────────────────────────────
app.post("/api/exchange", async (req, reply) => {
  const body = (req.body as any) ?? {};
  const walletIds: string[] | undefined = body.walletIds;
  // TEST-ONLY: wrongSecret=true proves the pre-90% intermediary gate by proving with
  // a random (wrong) secret — the node must reject it (Spike A negative).
  const opts = body.wrongSecret === true
    ? { overrideIntermediarySecret: crypto.getRandomValues(new Uint8Array(32)) }
    : undefined;
  try {
    const batches = await serialize(() => exchangeAll(walletIds, opts));
    send(reply, 200, { batches });
  } catch (e) {
    handleError(reply, e, "exchange");
  }
});

// ────────────────────────────────────────────────────────────────────────────
// POST /api/cancel {walletIds?} — cancel holders' TOKENX → NIGHT refund (sale open)
// ────────────────────────────────────────────────────────────────────────────
app.post("/api/cancel", async (req, reply) => {
  const body = (req.body as any) ?? {};
  const walletIds: string[] | undefined = body.walletIds;
  try {
    const batches = await serialize(() => cancelAll(walletIds));
    send(reply, 200, { batches });
  } catch (e) {
    handleError(reply, e, "cancel");
  }
});

// ────────────────────────────────────────────────────────────────────────────
// POST /api/withdraw {} — owner drains the NIGHT vault (released mode, sale locked)
// ────────────────────────────────────────────────────────────────────────────
app.post("/api/withdraw", async (_req, reply) => {
  try {
    const result = await serialize(() => withdraw());
    send(reply, 200, { result });
  } catch (e) {
    handleError(reply, e, "withdraw");
  }
});

// ────────────────────────────────────────────────────────────────────────────

function handleError(reply: any, e: unknown, where: string): void {
  const msg = e instanceof Error ? e.message : String(e);
  let decoded: string | undefined;
  try {
    decoded = decodeNodeRejection(msg);
  } catch {
    /* ignore */
  }
  emit("error", `${where} failed: ${msg}`, decoded ? { decoded } : {});
  console.error(`[${where}] error:`, e instanceof Error ? (e.stack ?? e.message) : e);
  send(reply, 500, { error: msg, where, decoded });
}

async function bootstrap(): Promise<void> {
  // Gated secrets are deterministic from the master seed, so re-derive them at boot — a deployed
  // presale (current or reused) stays settle-able after a restart without a redeploy.
  store.secrets = derivePresaleSecrets();
  // Resolve the deployed address up front (best-effort).
  try {
    store.contractAddress = readContractAddress();
    console.log("contract address:", store.contractAddress);
  } catch (e) {
    console.warn("no deployed contract address yet:", e instanceof Error ? e.message : e);
  }

  await app.listen({ port: PORT, host: "0.0.0.0" });
  console.log(`harness server listening on http://127.0.0.1:${PORT}`);

  // Warm the master wallet + campaign cache in the background so the first
  // /api/state is fast, then seed the funder pool so the funders exist before
  // the first /api/wallets/batch request (this is the priority — it hides the
  // per-funder change-latency during batch funding). Don't block listen.
  (async () => {
    try {
      await getMaster();
      await buildState(true);
      emit("ready", "harness warmed (master wallet + campaign cached)");
      // Seed the funder pool at STARTUP (master + FUNDER_POOL_SIZE-1 secondaries).
      await initFunderPool();
      await buildState(true); // refresh so funders show in /api/state
      emit("ready", "funder pool ready");
    } catch (e) {
      console.warn("warm-up failed (will retry lazily on first request):", e instanceof Error ? e.message : e);
    }
  })();
}

bootstrap().catch((e) => {
  console.error("server bootstrap failed:", e);
  process.exit(1);
});
