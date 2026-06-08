/* @name UpsertCampaign */
INSERT INTO campaign (
    contract_address, price, target_tickets, status,
    tickets_minted, night_received, settlements, vault_value,
    ticket_name, token_name, updated_height, updated_at
) VALUES (
    :contract_address!, :price!, :target_tickets!, :status!,
    :tickets_minted!, :night_received!, :settlements!, :vault_value!,
    :ticket_name!, :token_name!, :updated_height!, NOW()
)
ON CONFLICT (contract_address) DO UPDATE SET
    price          = EXCLUDED.price,
    target_tickets = EXCLUDED.target_tickets,
    status         = EXCLUDED.status,
    tickets_minted = EXCLUDED.tickets_minted,
    night_received = EXCLUDED.night_received,
    settlements    = EXCLUDED.settlements,
    vault_value    = EXCLUDED.vault_value,
    ticket_name    = EXCLUDED.ticket_name,
    token_name     = EXCLUDED.token_name,
    updated_height = EXCLUDED.updated_height,
    updated_at     = NOW()
RETURNING contract_address;

/* @name GetCampaign */
SELECT * FROM campaign WHERE contract_address = :contract_address!;

/* @name GetCampaigns */
SELECT * FROM campaign ORDER BY updated_at DESC;

/* @name InsertSettlementSnapshot */
INSERT INTO settlement_snapshot (
    contract_address, block_height, settlements, tickets_minted, night_received, status
) VALUES (
    :contract_address!, :block_height!, :settlements!, :tickets_minted!, :night_received!, :status!
)
ON CONFLICT (contract_address, settlements) DO NOTHING
RETURNING id;

/* @name GetSettlements */
SELECT * FROM settlement_snapshot
WHERE contract_address = :contract_address!
ORDER BY settlements DESC
LIMIT :limit!
OFFSET :offset!;
