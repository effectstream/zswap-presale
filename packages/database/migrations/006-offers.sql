-- Durable POSTed buyer offers — replaces the operator's in-memory store.offers (which was lost on
-- restart). The browser builds + proves an unbalanced USDMx→TOKENX offer and POSTs it to the operator,
-- which validates it (crypto wellFormed + segment-0 deltas + chain liveness vs spent_nullifiers/
-- known_roots) and inserts a row here. The operator's batcher reads pending rows to merge into the
-- gated exchange; rows are hard-DELETEd when settled OR when an input nullifier is later observed spent
-- on chain (the midnight-nullifier STM reap — see state-machine.ts).
CREATE TABLE offers (
    id               TEXT PRIMARY KEY,
    contract_address TEXT NOT NULL,
    tokens           NUMERIC NOT NULL,                 -- TOKENX this offer takes
    night            NUMERIC NOT NULL,                 -- payment (price·tokens) in USDMx; column kept as
                                                       -- `night` for parity with campaign.night_received
    proven_tx        TEXT NOT NULL,                    -- serialized proven offer, lowercase hex (no 0x)
    buyer_address    TEXT,                             -- buyer's shielded address (display / holdings)
    kind             TEXT NOT NULL DEFAULT 'exchange', -- 'exchange' (buy) | 'cancel'
    status           TEXT NOT NULL DEFAULT 'pending',  -- 'pending' | 'settled'
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_offers_pending ON offers (contract_address, status, created_at);

-- One row per shielded input nullifier an offer consumes. The PRIMARY KEY is the durable, chain-wide
-- double-spend dedup that replaces the operator's in-memory acceptedNullifiers set: the same coin can't
-- back two pending offers (it would double-count toward 90%). The nullifier hex is canonical
-- lowercase/no-0x — IDENTICAL to the engine's collectNullifiers + the node's canonHex — so a
-- spent_nullifiers entry compares equal here (load-bearing for the reap). ON DELETE CASCADE: deleting
-- the offer (settle or reap) clears its nullifier rows.
CREATE TABLE offer_nullifiers (
    nullifier TEXT PRIMARY KEY,
    offer_id  TEXT NOT NULL REFERENCES offers(id) ON DELETE CASCADE
);
CREATE INDEX idx_offer_nullifiers_offer ON offer_nullifiers (offer_id);
