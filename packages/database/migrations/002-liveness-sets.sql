-- Phase 4B liveness sets for POSTed ZSwap offer validation, so the 90% accumulation can
-- be trusted: an accepted offer must reference coins that exist and are unspent on chain.
--
-- spent_nullifiers: append-only record of every shielded nullifier spent on chain
-- (populated by the Midnight:Nullifier sync primitive — one row per ZswapInput spend).
-- Never pruned: a coin spent long ago is still spent, so a lookup is a definitive
-- "has this coin ever been spent?". The validator rejects an offer whose input nullifier
-- is present here (chain-level double-spend, beyond the operator's local POST dedup).
CREATE TABLE spent_nullifiers (
    nullifier TEXT PRIMARY KEY,
    height BIGINT NOT NULL,
    recorded_at TIMESTAMPTZ DEFAULT NOW()
);

-- known_roots: recent coin-commitment merkle-tree roots the chain has held (scraped from
-- the indexer's zswapMerkleTreeRoot per block), mirroring the ledger's `past_roots`.
-- Pruned to the configured root window — the chain only accepts proofs against roots
-- inside that window — so it's a rolling set keyed by the block time the root was last
-- seen. An offer whose input proves against a root absent here cannot settle (fabricated
-- or aged-out root) and is rejected.
CREATE TABLE known_roots (
    root TEXT PRIMARY KEY,
    height BIGINT NOT NULL,
    last_seen_ms BIGINT NOT NULL
);
