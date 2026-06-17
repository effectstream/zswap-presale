// Phase 3 SPIKE — can a REAL buyer's independently-proven offer settle a GATED sale?
//
// The buyer proves their OWN unbalanced NIGHT→TOKENX offer (no contract call) and
// serializes it (the bytes they'd POST). The operator deserializes it, merges it into
// the gated `exchange` call it proves with the intermediary secret, and submits one
// atomic tx. We use a GATED sale (target 10 → threshold90 9; a single 1-token buy stays
// at sold 1 < 9) so the buyer CANNOT self-serve — only the operator's secret can settle
// it. That is exactly the Phase 3 case the spike must prove out.

process.env["BATCH_LIMIT"] ??= "4";
process.env["FUNDER_POOL_SIZE"] ??= "2";
process.env["MIDNIGHT_STORAGE_PASSWORD"] ??= "YourPasswordMy1!";

import { assert } from "../helpers.ts";

const PRICE = 10n;

export async function realBuyerSpike(): Promise<void> {
  const { redeploy } = await import("../../operator/src/deploy.ts");
  const { getMaster, getMasterProviders, initFunderPool, createAndFundBuyers } = await import(
    "../../operator/src/wallet-manager.ts"
  );
  const { readOnChainCampaign, tokenXColor, readShieldedBalance, waitForShieldedSync } = await import(
    "../../operator/src/midnight.ts"
  );
  const { buildProvenBuyerOffer, exchangeProvenBuyerOffers } = await import("../../operator/src/real-buyer.ts");

  await getMaster();
  await initFunderPool();
  const providers = await getMasterProviders();

  const { contractAddress } = await redeploy({ price: PRICE, target: 10n, nightReleased: true, tokenName: "RealBuyer" });
  await assert("spike deploy: target 10, threshold90 9, GATED (sold 0 < 9)", async () => {
    const c = await readOnChainCampaign(providers, contractAddress);
    return !!c && c.threshold90 === 9n && c.tokensSold === 0n && c.status === 0;
  });

  // One real buyer, funded with exactly price·1 NIGHT (the exact-coin path).
  const [buyer] = await createAndFundBuyers(1, 1, 1, PRICE);

  // Balancer readiness (the merged tx submits via :3334).
  const balUrl = process.env["BALANCER_URL"] ?? "http://localhost:3334";
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(balUrl, { signal: AbortSignal.timeout(2000) });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  // BUYER side — proves their OWN offer and serializes it (the bytes they would POST).
  let serialized: Uint8Array | null = null;
  await assert("buyer: proves their OWN offer client-side → serializable bytes (the POST)", async () => {
    serialized = await buildProvenBuyerOffer(buyer, 1n, PRICE, contractAddress);
    return serialized instanceof Uint8Array && serialized.length > 0;
  });

  // OPERATOR side — deserialize + merge into the gated exchange + submit (one atomic tx).
  await assert("operator: deserializes + merges the proven buyer offer into the gated exchange + submits", async () => {
    const res = await exchangeProvenBuyerOffers([serialized!], 1n, PRICE);
    return !!res.blockHash && res.buyers === 1;
  });

  // The gated exchange settled the REAL buyer's offer (sold 0→1, still open at <90%).
  await assert("on-chain: gated exchange settled the real buyer (sold 0→1, exchangeCount 1, still open)", async () => {
    const c = await readOnChainCampaign(providers, contractAddress);
    return !!c && c.tokensSold === 1n && c.exchangeCount === 1n && c.status === 0;
  });

  // The buyer actually received their TOKENX on-chain.
  await assert("buyer received 1 TOKENX on-chain (the offer's self-addressed output landed)", async () => {
    const w = buyer.handle.result.wallet;
    await waitForShieldedSync(w);
    const bal = await readShieldedBalance(w, tokenXColor(contractAddress));
    return bal === 1n;
  });
}
