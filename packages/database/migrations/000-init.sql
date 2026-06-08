-- Preorder campaign state, indexed from the on-chain PreorderSettlement contract
-- by the Midnight sync node (PrimitiveTypeMidnightGeneric reading the contract ledger).

-- Current (latest) state of each deployed campaign. One row per contract address.
CREATE TABLE campaign (
    contract_address TEXT PRIMARY KEY,
    price            NUMERIC NOT NULL,         -- NIGHT per 1 ticket
    target_tickets   NUMERIC NOT NULL,         -- N: total tickets the campaign sells
    status           TEXT    NOT NULL,         -- 'open' | 'complete' | 'failed'
    tickets_minted   NUMERIC NOT NULL DEFAULT 0,
    night_received   NUMERIC NOT NULL DEFAULT 0,
    settlements      BIGINT  NOT NULL DEFAULT 0, -- number of batch settlements applied
    vault_value      NUMERIC NOT NULL DEFAULT 0, -- NIGHT currently held in the contract vault
    ticket_name      TEXT    NOT NULL DEFAULT '', -- human-readable ticket name (Opaque<"string">)
    token_name       TEXT    NOT NULL DEFAULT '', -- human-readable token name (Opaque<"string">)
    updated_height   BIGINT  NOT NULL DEFAULT 0,
    updated_at       TIMESTAMPTZ DEFAULT NOW()
);

-- History: one row per observed batch settlement (settlements counter increment).
-- Lets the UI/operator show "X blocks to complete N tickets" progress over time.
CREATE TABLE settlement_snapshot (
    id               SERIAL PRIMARY KEY,
    contract_address TEXT    NOT NULL,
    block_height     BIGINT  NOT NULL,
    settlements      BIGINT  NOT NULL,         -- the settlement counter at this snapshot
    tickets_minted   NUMERIC NOT NULL,         -- cumulative tickets after this settlement
    night_received   NUMERIC NOT NULL,         -- cumulative NIGHT after this settlement
    status           TEXT    NOT NULL,
    observed_at      TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (contract_address, settlements)
);

CREATE INDEX IF NOT EXISTS idx_settlement_snapshot_contract
    ON settlement_snapshot (contract_address, settlements DESC);
