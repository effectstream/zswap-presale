-- Token SYMBOL (ticker) per campaign — a deploy-time arg on the presale contract,
-- stored on-chain as `tokenSymbol: Opaque<"string">` alongside the existing `tokenName`.
-- DEFAULT '' is correct for every pre-existing row (those contracts had no symbol; the
-- UI falls back to deriving a ticker from the name when this is empty).
ALTER TABLE campaign ADD COLUMN IF NOT EXISTS token_symbol TEXT NOT NULL DEFAULT '';
