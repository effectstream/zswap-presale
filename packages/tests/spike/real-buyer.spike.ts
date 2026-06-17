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

/**
 * Phase 4 spike — does Transaction.wellFormed (the reference validator's crypto check)
 * pass on OUR proven offers? Our offers are proven-UNBOUND ("pre-binding"); the
 * zswap-da validator validates finalized ("binding") Lace offers, so we must learn
 * whether wellFormed accepts pre-binding or needs .bind() first. We also confirm it
 * REJECTS a tampered offer (so it's a real check, not a no-op). Strictness mirrors
 * refstate.ts: enforceBalancing=false (open offers are unbalanced), verifyNativeProofs=
 * true (verify the ZK proofs), enforceLimits=false; against a blank LedgerState.
 */
export async function wellFormedSpike(): Promise<void> {
  const { redeploy } = await import("../../operator/src/deploy.ts");
  const { getMaster, getMasterProviders, initFunderPool, createAndFundBuyers } = await import(
    "../../operator/src/wallet-manager.ts"
  );
  const { buildProvenBuyerOffer } = await import("../../operator/src/real-buyer.ts");
  const { Transaction, LedgerState, WellFormedStrictness } = (await import("@midnight-ntwrk/ledger-v8")) as any;

  await getMaster();
  await initFunderPool();
  await getMasterProviders();
  const { contractAddress } = await redeploy({ price: PRICE, target: 10n, nightReleased: true, tokenName: "WellFormed" });
  const [buyer] = await createAndFundBuyers(1, 1, 1, PRICE);
  // No balancer needed — this spike only BUILDS + proves an offer and checks wellFormed
  // locally (no on-chain submit).

  // A real PROVEN buyer offer, exactly as POSTed (proven-unbound / "pre-binding").
  const serialized = await buildProvenBuyerOffer(buyer, 1n, PRICE, contractAddress);

  const NETWORK = "undeployed";
  const strictness = () => {
    const s = new WellFormedStrictness();
    s.enforceBalancing = false;
    s.verifyNativeProofs = true;
    s.verifyContractProofs = true;
    s.verifySignatures = true;
    s.enforceLimits = false;
    return s;
  };

  // Records which form wellFormed accepts, so Phase A knows whether to bind first.
  let acceptedForm: "pre-binding" | "after-bind" | "none" = "none";

  await assert("wellFormed: ACCEPTS our real proven offer (pre-binding, or after .bind())", async () => {
    const blank = LedgerState.blank(NETWORK);
    const tx = Transaction.deserialize("signature", "proof", "pre-binding", serialized);
    try {
      tx.wellFormed(blank, strictness(), new Date());
      acceptedForm = "pre-binding";
      return true;
    } catch (e) {
      console.log(`  pre-binding wellFormed threw: ${(e as Error).message} — trying .bind()…`);
      try {
        tx.bind().wellFormed(LedgerState.blank(NETWORK), strictness(), new Date());
        acceptedForm = "after-bind";
        return true;
      } catch (e2) {
        console.log(`  after-bind wellFormed ALSO threw: ${(e2 as Error).message}`);
        return false;
      }
    }
  });
  console.log(`  → wellFormed accepts the offer in form: ${acceptedForm}`);

  await assert("wellFormed: REJECTS a tampered offer (corruption is caught)", async () => {
    const bad = Uint8Array.from(serialized);
    for (let i = 64; i < 96 && i < bad.length; i++) bad[i] ^= 0xff; // corrupt the proof region
    try {
      const tx = Transaction.deserialize("signature", "proof", "pre-binding", bad);
      try {
        tx.wellFormed(LedgerState.blank(NETWORK), strictness(), new Date());
      } catch {
        return true; // wellFormed rejected the corruption
      }
      try {
        tx.bind().wellFormed(LedgerState.blank(NETWORK), strictness(), new Date());
        return false; // accepted a tampered offer — bad
      } catch {
        return true;
      }
    } catch {
      return true; // deserialize rejected the corrupted blob — also a valid rejection
    }
  });
}
