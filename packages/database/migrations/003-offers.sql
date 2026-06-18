-- Durable POSTed ZSwap buyer offers (the "DA layer"). The frontend builds + proves an
-- unbalanced NIGHT→TOKENX offer in the browser and POSTs it to the sync node, which
-- validates it (crypto + segment-0 deltas + liveness vs spent_nullifiers/known_roots) and
-- inserts a row here. The operator's batcher reads pending rows to merge into the gated
-- exchange; rows are hard-DELETEd when settled OR when an input nullifier is later observed
-- spent on chain (the midnight-nullifier STM transition — see state-machine.ts). Replaces
-- the operator's in-memory store.offers (which was lost on restart).
CREATE TABLE offers (
    id               TEXT PRIMARY KEY,
    contract_address TEXT NOT NULL,
    tokens           NUMERIC NOT NULL,         -- TOKENX this offer takes
    night            NUMERIC NOT NULL,         -- price·tokens (authoritative, set by the node)
    proven_tx        TEXT NOT NULL,            -- serialized proven "unbound" tx, lowercase hex (no 0x)
    buyer_address    TEXT,                     -- buyer's shielded address (display / holdings)
    status           TEXT NOT NULL DEFAULT 'pending',  -- 'pending' | 'settled'
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_offers_pending ON offers (contract_address, status, created_at);

-- One row per shielded input nullifier an offer consumes. The PRIMARY KEY is the durable,
-- chain-wide dedup that replaces the operator's in-memory acceptedNullifiers set: the same
-- coin can't back two pending offers (it would double-count toward 90%). The nullifier hex
-- is canonical lowercase/no-0x — IDENTICAL to state-machine.ts canonHex + the engine's
-- collectNullifiers — so a spent_nullifiers entry compares equal here (load-bearing for the
-- reap). ON DELETE CASCADE: deleting the offer (settle or reap) clears its nullifier rows.
CREATE TABLE offer_nullifiers (
    nullifier  TEXT NOT NULL,
    offer_id   TEXT NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
    PRIMARY KEY (nullifier)
);
CREATE INDEX idx_offer_nullifiers_offer ON offer_nullifiers (offer_id);
