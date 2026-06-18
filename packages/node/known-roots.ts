// Phase 4B known-roots poller. The Midnight ZswapRoot sync primitive isn't available in
// our @effectstream/sm version, so we scrape the indexer's per-RegularTransaction
// `zswapMerkleTreeRoot` (the SCALE 33-byte "73…" run — the SAME canonical form
// extract-root.ts produces from an offer's input) into the windowed known_roots set.
// The offer validator checks an offer's input root against this set (root-known liveness):
// a root absent here is fabricated or aged out, so the offer can't settle.

import { upsertKnownRoot, pruneKnownRoots } from "@midnight-preorder/database";
import { INDEXER_GRAPHQL, ROOT_WINDOW_SECONDS } from "./env.ts";

const INTERVAL_MS = 5_000;
const FIRST_SCAN_DEPTH = 500; // blocks back on the first tick; then incremental.

async function gql(query: string): Promise<any> {
  const res = await fetch(INDEXER_GRAPHQL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(5_000),
  });
  return await res.json();
}

const canon = (s: string): string => s.replace(/^0x/i, "").toLowerCase();

/** Poll the indexer for new blocks' zswap roots and maintain the windowed known_roots set. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function startKnownRootsPoller(dbConn: any): void {
  let inFlight = false;
  let lastScanned = 0;

  const tick = async (): Promise<void> => {
    if (inFlight) return;
    inFlight = true;
    try {
      const latest = (await gql(`{ block { height } }`))?.data?.block?.height ?? 0;
      if (!latest) return;
      const from = Math.max(1, lastScanned ? lastScanned + 1 : latest - FIRST_SCAN_DEPTH);
      let latestMs = 0;
      for (let h = from; h <= latest; h++) {
        const b = (
          await gql(
            `query{ block(offset:{height:${h}}){ timestamp transactions { __typename ... on RegularTransaction { zswapMerkleTreeRoot } } } }`,
          )
        )?.data?.block;
        if (!b) continue;
        const ts = typeof b.timestamp === "number" ? b.timestamp : Date.parse(b.timestamp ?? "") || 0;
        if (ts > latestMs) latestMs = ts;
        for (const t of b.transactions ?? []) {
          if (t?.zswapMerkleTreeRoot) {
            await upsertKnownRoot.run(
              { root: canon(String(t.zswapMerkleTreeRoot)), height: h, last_seen_ms: ts || Date.now() },
              dbConn,
            );
          }
        }
      }
      lastScanned = latest;
      // Prune by chain time (the newest block's timestamp), mirroring the ledger's window.
      if (latestMs) await pruneKnownRoots.run({ cutoff_ms: latestMs - ROOT_WINDOW_SECONDS * 1000 }, dbConn);
    } catch (e) {
      console.warn("[known-roots] tick failed:", e instanceof Error ? e.message : e);
    } finally {
      inFlight = false;
    }
  };

  setTimeout(() => void tick(), INTERVAL_MS);
  setInterval(() => void tick(), INTERVAL_MS);
  console.log(`[known-roots] poller started (every ${INTERVAL_MS}ms; first scan depth ${FIRST_SCAN_DEPTH})`);
}
