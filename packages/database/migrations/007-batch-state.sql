-- Durable "90% batch started" guard. When committed offers for a contract cross the 90% threshold, the
-- operator atomically marks it here (INSERT ... ON CONFLICT DO NOTHING) and runs the settlement series
-- exactly once. Persisting it (vs the operator's old in-memory store.autoBatchFired) means the trigger
-- fires once and survives an operator restart. One row per contract = the batch series has begun.
CREATE TABLE batch_state (
    contract_address TEXT PRIMARY KEY,
    started_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
