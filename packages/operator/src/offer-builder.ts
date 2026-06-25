/**
 * offer-builder.ts — turn funded buyers into PENDING exchange offers.
 *
 * A buyer's exchange "offer" is the pair (NIGHT input, self-addressed TOKENX
 * output). In the guaranteed-only mechanism those legs are UNBALANCED on their own
 * and can only be proven once merged with the intermediary's `exchange` call
 * (exchange.ts does that). So "building" an offer here means: confirm the buyer is
 * funded with an EXACT price·tokens NIGHT coin (the thing exchange will spend),
 * then record a pending offer. The heavy prove happens in /api/exchange when the
 * legs are folded in.
 */

import { store, type OfferRecord, type WalletRecord } from "./store.ts";
import { emit } from "./events.ts";
import {
  tokenXColor,
  findExactCoin,
  waitForShieldedSync,
  readOnChainCampaign,
} from "./midnight.ts";
import { getMasterProviders } from "./wallet-manager.ts";

export interface BuiltOffer {
  id: string;
  walletId: string;
  tokens: bigint;
  night: bigint;
  kind: "exchange";
  status: string;
}

/**
 * Build pending exchange offers for the given buyers (default: all funded buyers
 * with no existing pending exchange offer). Validates each buyer holds an exact
 * NIGHT coin for price·tokens.
 */
export async function buildOffers(walletIds?: string[]): Promise<BuiltOffer[]> {
  const providers = await getMasterProviders();
  const campaign = await readOnChainCampaign(providers, store.contractAddress);
  if (!campaign) throw new Error("could not read on-chain campaign");
  const price = campaign.price; // USDMx per FULL token
  const scale = campaign.scale; // base units per full token
  // The buyer pays in shielded USDMx (minted by the tokenswap contract), not NIGHT.
  const USDMX_COLOR = tokenXColor(store.tokenswapAddress);

  let buyers: WalletRecord[] = store.buyers();
  if (walletIds && walletIds.length) {
    const set = new Set(walletIds);
    buyers = buyers.filter((w) => set.has(w.id));
  }

  // Skip buyers that already have a pending/exchanged exchange offer.
  const alreadyHasExchange = new Set(
    [...store.offers.values()].filter((o) => o.kind === "exchange").map((o) => o.walletId),
  );

  const out: BuiltOffer[] = [];
  for (const rec of buyers) {
    if (alreadyHasExchange.has(rec.id)) continue;
    const tokens = rec.tokens;
    if (tokens <= 0n) {
      emit("offer", `skipping ${rec.id} (no TOKENX target)`, { walletId: rec.id });
      continue;
    }
    const night = (price * tokens) / scale; // tokens are base units; price is per full token

    // Confirm the buyer is synced; build ONLY if it already holds the exact NIGHT
    // coin exchange will spend. Buyers still being funded (the batch funds wallets
    // sequentially, so funding can still be in flight when this is called) are
    // SKIPPED — not failed — so one unfunded buyer never 500s the whole batch.
    // Re-run /api/offers/build once funding completes to pick up the rest.
    await waitForShieldedSync(rec.handle.result.wallet);
    try {
      await findExactCoin(rec.handle.result.wallet, USDMX_COLOR, night);
    } catch {
      emit(
        "offer",
        `skipping ${rec.id}: not yet funded with ${night} USDMx (funding may still be in flight) — retry later`,
        { walletId: rec.id },
      );
      continue;
    }

    const id = store.nextOfferId();
    const offer: OfferRecord = {
      id,
      walletId: rec.id,
      tokens,
      night,
      kind: "exchange",
      status: "pending",
    };
    store.offers.set(id, offer);
    out.push({ id, walletId: rec.id, tokens, night, kind: "exchange", status: "pending" });
    emit("offer", `built exchange offer ${id} for ${rec.id} (${tokens} TOKENX, ${night} USDMx)`, {
      walletId: rec.id,
      offerId: id,
    });
  }

  if (!out.length) emit("offer", "no new offers built (all buyers already have offers or are unfunded)");
  return out;
}
