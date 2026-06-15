-- ZSwap presale state, indexed from the on-chain ZSwapPresale contract by the
-- Midnight sync node (PrimitiveTypeMidnightGeneric reading the contract ledger).

-- Current (latest) state of each deployed presale. One row per contract address.
CREATE TABLE campaign (
    contract_address TEXT PRIMARY KEY,
    price            NUMERIC NOT NULL,         -- NIGHT per 1 TOKENX
    target_tokens    NUMERIC NOT NULL,         -- N: total TOKENX the sale issues
    threshold90      NUMERIC NOT NULL DEFAULT 0, -- 90% of N (intermediary-gated below this)
    status           TEXT    NOT NULL,         -- 'open' | 'locked'
    night_mode       INTEGER NOT NULL DEFAULT 1, -- 0=locked (pump.fun) | 1=released (presale)
    tokens_sold      NUMERIC NOT NULL DEFAULT 0, -- Σ TOKENX dispensed, net of cancels
    night_received   NUMERIC NOT NULL DEFAULT 0, -- NIGHT currently banked (== vault value)
    exchange_count   BIGINT  NOT NULL DEFAULT 0, -- number of exchange calls applied
    cancel_count     BIGINT  NOT NULL DEFAULT 0, -- number of cancel calls applied
    vault_value      NUMERIC NOT NULL DEFAULT 0, -- NIGHT currently held in the contract vault
    token_name       TEXT    NOT NULL DEFAULT '', -- human-readable TOKENX name (Opaque<"string">)
    updated_height   BIGINT  NOT NULL DEFAULT 0,
    updated_at       TIMESTAMPTZ DEFAULT NOW()
);

-- History: one row per observed exchange (exchange_count increment). Lets the
-- UI/operator show "X blocks to sell N TOKENX" progress over time.
CREATE TABLE exchange_snapshot (
    id               SERIAL PRIMARY KEY,
    contract_address TEXT    NOT NULL,
    block_height     BIGINT  NOT NULL,
    exchange_count   BIGINT  NOT NULL,         -- the exchange counter at this snapshot
    tokens_sold      NUMERIC NOT NULL,         -- cumulative TOKENX after this exchange
    night_received   NUMERIC NOT NULL,         -- cumulative NIGHT after this exchange
    status           TEXT    NOT NULL,
    observed_at      TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (contract_address, exchange_count)
);

CREATE INDEX IF NOT EXISTS idx_exchange_snapshot_contract
    ON exchange_snapshot (contract_address, exchange_count DESC);
