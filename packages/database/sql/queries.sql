/* @name UpsertCampaign */
INSERT INTO campaign (
    contract_address, price, target_tokens, threshold90, status, night_mode,
    tokens_sold, night_received, exchange_count, cancel_count, vault_value,
    token_name, token_symbol, updated_height, updated_at
) VALUES (
    :contract_address!, :price!, :target_tokens!, :threshold90!, :status!, :night_mode!,
    :tokens_sold!, :night_received!, :exchange_count!, :cancel_count!, :vault_value!,
    :token_name!, :token_symbol!, :updated_height!, NOW()
)
ON CONFLICT (contract_address) DO UPDATE SET
    price          = EXCLUDED.price,
    target_tokens  = EXCLUDED.target_tokens,
    threshold90    = EXCLUDED.threshold90,
    status         = EXCLUDED.status,
    night_mode     = EXCLUDED.night_mode,
    tokens_sold    = EXCLUDED.tokens_sold,
    night_received = EXCLUDED.night_received,
    exchange_count = EXCLUDED.exchange_count,
    cancel_count   = EXCLUDED.cancel_count,
    vault_value    = EXCLUDED.vault_value,
    token_name     = EXCLUDED.token_name,
    token_symbol   = EXCLUDED.token_symbol,
    updated_height = EXCLUDED.updated_height,
    updated_at     = NOW()
RETURNING contract_address;

/* @name GetCampaign */
SELECT * FROM campaign WHERE contract_address = :contract_address!;

/* @name GetCampaigns */
SELECT c.*, t.deployer, t.label
FROM campaign c
LEFT JOIN tracked_contracts t ON t.contract_address = c.contract_address
ORDER BY c.updated_at DESC;

/* @name InsertExchangeSnapshot */
INSERT INTO exchange_snapshot (
    contract_address, block_height, exchange_count, tokens_sold, night_received, status
) VALUES (
    :contract_address!, :block_height!, :exchange_count!, :tokens_sold!, :night_received!, :status!
)
ON CONFLICT (contract_address, exchange_count) DO NOTHING
RETURNING id;

/* @name GetExchanges */
SELECT * FROM exchange_snapshot
WHERE contract_address = :contract_address!
ORDER BY exchange_count DESC
LIMIT :limit!
OFFSET :offset!;

/* @name InsertTrackedContract */
INSERT INTO tracked_contracts (contract_address, label, deployer)
VALUES (:contract_address!, :label!, :deployer!)
ON CONFLICT (contract_address) DO UPDATE SET
    label = EXCLUDED.label,
    deployer = COALESCE(NULLIF(EXCLUDED.deployer, ''), tracked_contracts.deployer)
RETURNING contract_address;

/* @name GetTrackedContracts */
SELECT * FROM tracked_contracts ORDER BY added_at ASC;

/* @name DeleteTrackedContract */
DELETE FROM tracked_contracts WHERE contract_address = :contract_address!
RETURNING contract_address;

/* @name InsertSpentNullifier */
INSERT INTO spent_nullifiers (nullifier, height)
VALUES (:nullifier!, :height!)
ON CONFLICT (nullifier) DO NOTHING;

/* @name IsNullifierSpent */
SELECT nullifier FROM spent_nullifiers WHERE nullifier = :nullifier! LIMIT 1;

/* @name UpsertKnownRoot */
INSERT INTO known_roots (root, height, last_seen_ms)
VALUES (:root!, :height!, :last_seen_ms!)
ON CONFLICT (root) DO UPDATE SET last_seen_ms = EXCLUDED.last_seen_ms, height = EXCLUDED.height;

/* @name IsKnownRoot */
SELECT root FROM known_roots WHERE root = :root! LIMIT 1;

/* @name PruneKnownRoots */
DELETE FROM known_roots WHERE last_seen_ms < :cutoff_ms!;

/* @name InsertOffer */
INSERT INTO offers (id, contract_address, tokens, night, proven_tx, buyer_address, kind)
VALUES (:id!, :contract_address!, :tokens!, :night!, :proven_tx!, :buyer_address, :kind!)
RETURNING id;

/* @name InsertOfferNullifier */
INSERT INTO offer_nullifiers (nullifier, offer_id)
VALUES (:nullifier!, :offer_id!)
ON CONFLICT (nullifier) DO NOTHING
RETURNING nullifier;

/* @name GetPendingOffers */
SELECT id, contract_address, tokens, night, proven_tx, buyer_address, kind, created_at
FROM offers
WHERE contract_address = :contract_address! AND status = 'pending'
ORDER BY created_at ASC;

/* @name DeleteOffer */
DELETE FROM offers WHERE id = :id! RETURNING id;

/* @name DeleteOfferByNullifier */
DELETE FROM offers
WHERE id IN (SELECT offer_id FROM offer_nullifiers WHERE nullifier = :nullifier!)
RETURNING id;

/* @name MarkBatchStarted */
INSERT INTO batch_state (contract_address)
VALUES (:contract_address!)
ON CONFLICT (contract_address) DO NOTHING
RETURNING contract_address;

/* @name GetBatchState */
SELECT contract_address, started_at FROM batch_state WHERE contract_address = :contract_address!;

/* @name DeleteBatchState */
DELETE FROM batch_state WHERE contract_address = :contract_address! RETURNING contract_address;
