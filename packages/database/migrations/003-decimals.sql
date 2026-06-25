-- Token decimals per campaign. 1 full token = 10^decimals base units. The on-chain
-- amounts (target_tokens, tokens_sold, threshold90) are in BASE units; the UI shows full
-- tokens and price is NIGHT per FULL token. Hard-coded to 8 today (a deploy-time arg on
-- the contract), so DEFAULT 8 is correct for every existing + new row — no writer change
-- needed. Buyer amount math reads the authoritative `decimals`/`scale` from the on-chain
-- ledger directly; this column is for display.
ALTER TABLE campaign ADD COLUMN IF NOT EXISTS decimals INTEGER NOT NULL DEFAULT 8;
