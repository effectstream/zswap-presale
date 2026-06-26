// Operator ↔ Postgres. The durable buyer-offer store lives in the NODE's database (tables `offers`,
// `offer_nullifiers`, `batch_state` — created by the node's migrations). The operator keeps doing the
// offer validation, but reads/writes the offer tables here so committed offers survive a restart and the
// 90% trigger is guarded by the durable `batch_state` (not stale in-memory flags). The node owns
// migrations; the operator only runs the offer queries against the same Postgres.
import { getConnection } from "@effectstream/db";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pool: any = null;

/**
 * The shared pooled Postgres connection, opened once (lazily) and cached. Creds come from the env
 * (DB_HOST/DB_PORT/DB_USER/DB_PW/DB_NAME) — the SAME the node uses; PGLITE must be "false" to talk to
 * the real Postgres. The query bindings come from `@midnight-preorder/database` (pgtyped PreparedQuery).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getDb(): any {
  if (!pool) pool = getConnection();
  return pool;
}
