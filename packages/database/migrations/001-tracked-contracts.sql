-- User-registered presale contracts to track dynamically, in addition to the boot
-- contract the STM primitive follows. A runtime poller refreshes each one's campaign
-- row via the indexer. campaign/exchange_snapshot are already keyed by contract_address,
-- so no other schema change is needed.
CREATE TABLE IF NOT EXISTS tracked_contracts (
    contract_address TEXT PRIMARY KEY,
    label            TEXT NOT NULL DEFAULT '',
    added_at         TIMESTAMPTZ DEFAULT NOW()
);
