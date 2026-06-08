import { assert } from "../helpers.ts";

// Poll a predicate until it returns true or the deadline passes. The Midnight
// indexer opens its TCP port (8088) BEFORE its GraphQL endpoint is serving
// queries, so a one-shot check flakes — retry (see references/chains/midnight.md
// "Midnight indexer/contract timing gates in tests").
async function poll(
  fn: () => Promise<boolean>,
  timeoutMs: number,
  intervalMs = 3000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      if (await fn()) return true;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  if (lastErr) console.error("[midnight-ready] last error:", lastErr);
  return false;
}

export async function midnightReadyTest(): Promise<void> {
  await assert("Midnight node responds on 9944", () =>
    poll(async () => {
      const res = await fetch("http://localhost:9944", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "system_health", params: [] }),
      });
      const json = (await res.json()) as any;
      return json.result != null;
    }, 60_000),
  );

  await assert("Midnight indexer GraphQL responds on 8088", () =>
    poll(async () => {
      const res = await fetch("http://localhost:8088/api/v3/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "{ __typename }" }),
      });
      return res.ok;
    }, 90_000),
  );
}
