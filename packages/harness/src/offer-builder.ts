/**
 * offer-builder.ts — turn funded buyers into PENDING settle offers.
 *
 * A buyer's settle "offer" is the pair (NIGHT input, self-addressed TICKET output).
 * In the gate.ts mechanism those legs are UNBALANCED on their own and can only be
 * proven once merged with the owner's settle call (settle.ts does that). So
 * "building" an offer here means: confirm the buyer is funded with an EXACT
 * price·tickets NIGHT coin (the thing settle will spend), then record a pending
 * offer. The heavy prove happens in /api/settle when the legs are folded in.
 */

import { store, type OfferRecord, type WalletRecord } from "./store.ts";
import { emit } from "./events.ts";
import {
  NIGHT_COLOR,
  findExactCoin,
  waitForShieldedSync,
  readOnChainCampaign,
} from "./midnight.ts";
import { getMasterProviders } from "./wallet-manager.ts";

export interface BuiltOffer {
  id: string;
  walletId: string;
  tickets: bigint;
  night: bigint;
  kind: "settle";
  status: string;
}

/**
 * Build pending settle offers for the given buyers (default: all funded buyers
 * with no existing pending settle offer). Validates each buyer holds an exact
 * NIGHT coin for price·tickets.
 */
export async function buildOffers(walletIds?: string[]): Promise<BuiltOffer[]> {
  const providers = await getMasterProviders();
  const campaign = await readOnChainCampaign(providers, store.contractAddress);
  if (!campaign) throw new Error("could not read on-chain campaign");
  const price = campaign.price;

  let buyers: WalletRecord[] = store.buyers();
  if (walletIds && walletIds.length) {
    const set = new Set(walletIds);
    buyers = buyers.filter((w) => set.has(w.id));
  }

  // Skip buyers that already have a pending/settled settle offer.
  const alreadyHasSettle = new Set(
    [...store.offers.values()].filter((o) => o.kind === "settle").map((o) => o.walletId),
  );

  const out: BuiltOffer[] = [];
  for (const rec of buyers) {
    if (alreadyHasSettle.has(rec.id)) continue;
    const tickets = rec.tickets;
    if (tickets <= 0n) {
      emit("offer", `skipping ${rec.id} (no ticket target)`, { walletId: rec.id });
      continue;
    }
    const night = price * tickets;

    // Confirm the buyer is synced; build ONLY if it already holds the exact NIGHT
    // coin settle will spend. Buyers still being funded (the batch funds wallets
    // sequentially, so funding can still be in flight when this is called) are
    // SKIPPED — not failed — so one unfunded buyer never 500s the whole batch.
    // Re-run /api/offers/build once funding completes to pick up the rest.
    await waitForShieldedSync(rec.handle.result.wallet);
    try {
      await findExactCoin(rec.handle.result.wallet, NIGHT_COLOR, night);
    } catch {
      emit(
        "offer",
        `skipping ${rec.id}: not yet funded with ${night} NIGHT (funding may still be in flight) — retry later`,
        { walletId: rec.id },
      );
      continue;
    }

    const id = store.nextOfferId();
    const offer: OfferRecord = {
      id,
      walletId: rec.id,
      tickets,
      night,
      kind: "settle",
      status: "pending",
    };
    store.offers.set(id, offer);
    out.push({ id, walletId: rec.id, tickets, night, kind: "settle", status: "pending" });
    emit("offer", `built settle offer ${id} for ${rec.id} (${tickets} tickets, ${night} NIGHT)`, {
      walletId: rec.id,
      offerId: id,
    });
  }

  if (!out.length) emit("offer", "no new offers built (all buyers already have offers or are unfunded)");
  return out;
}
