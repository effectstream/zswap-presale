-- The wallet address that registered (deployed) a tracked contract, so the UI can show a
-- "presales you deployed" section keyed off the connected browser wallet. Supplied by the
-- client on POST /api/contracts; '' when tracked without a connected wallet. Lives on
-- tracked_contracts (the registry); the campaigns list LEFT JOINs it in for display.
ALTER TABLE tracked_contracts ADD COLUMN IF NOT EXISTS deployer TEXT NOT NULL DEFAULT '';
