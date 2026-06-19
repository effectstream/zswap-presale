-- Durable "batch started" guard for the 90% settlement. When committed ZSwaps for a
-- contract cross the [90%, 100%] band, the sync node marks it started here (atomically,
-- once) and launches the operator's start command. Persisting it in the DB (vs the
-- operator's old in-memory store.autoBatchFired) means the trigger fires exactly once and
-- survives a restart. One row per contract; presence = the batch series has begun.
CREATE TABLE batch_state (
    contract_address TEXT PRIMARY KEY,
    started_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
