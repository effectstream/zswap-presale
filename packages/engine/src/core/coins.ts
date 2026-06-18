// Coin-selection + imbalance helpers shared by both environments. These operate on a
// WalletFacade's observable state and on unproven transactions, neither of which is
// environment-specific.

/** First emitted value of an rxjs-style observable, without importing rxjs. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function firstValue<T>(obs: any): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let sub: any;
    sub = obs.subscribe({
      next: (v: T) => {
        resolve(v);
        queueMicrotask(() => sub?.unsubscribe?.());
      },
      error: reject,
    });
  });
}

/** Find a synced shielded coin of `color` worth exactly `want` in a WalletFacade. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function findExactCoin(walletFacade: any, color: unknown, want: bigint) {
  const state = await firstValue<unknown>(walletFacade.state());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const localState = (state as any)?.shielded?.state?.state;
  if (!localState) throw new Error("could not read ZswapLocalState (shielded.state.state)");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const available: any[] = (state as any)?.shielded?.availableCoins ?? [];
  const matches = available.filter((c) => c.coin.type === color);
  const exact = matches.find((c) => c.coin.value === want);
  if (!exact) {
    throw new Error(
      `no coin worth exactly ${want} (available: ${matches.map((c) => c.coin.value).join(", ") || "none"})`,
    );
  }
  return { localState, coin: exact.coin };
}

/** Find the smallest synced shielded coin of `color` worth at least `min` (the buy
    spends it and returns change). Throws if no single coin covers `min`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function findCoinAtLeast(walletFacade: any, color: unknown, min: bigint) {
  const state = await firstValue<unknown>(walletFacade.state());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const localState = (state as any)?.shielded?.state?.state;
  if (!localState) throw new Error("could not read ZswapLocalState (shielded.state.state)");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const available: any[] = (state as any)?.shielded?.availableCoins ?? [];
  const matches = available
    .filter((c) => c.coin.type === color && (c.coin.value as bigint) >= min)
    .sort((a, b) => ((a.coin.value as bigint) < (b.coin.value as bigint) ? -1 : 1));
  const chosen = matches[0];
  if (!chosen) {
    const total = available
      .filter((c) => c.coin.type === color)
      .reduce((s, c) => s + (c.coin.value as bigint), 0n);
    throw new Error(`no single coin worth >= ${min} (total balance ${total})`);
  }
  return { localState, coin: chosen.coin };
}

/** Net imbalance of two colors in a given segment of an unproven tx (0 = balanced). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function checkImbalances(tx: any, segment: number, colorA: unknown, colorB: unknown): { a: bigint; b: bigint } {
  const m: Map<unknown, bigint> = tx.imbalances(segment);
  let a = 0n;
  let b = 0n;
  for (const [tt, v] of m) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const raw = (tt as any)?.raw ?? (tt as any)?.tag ?? String(tt);
    if (raw === colorA) a += v;
    if (raw === colorB) b += v;
  }
  return { a, b };
}
