import { test, expect } from "@playwright/test";

/**
 * TOKENX faucet/swap e2e — driven against the LIVE stack (`bun run dev`). Exercises the
 * four ops in the Faucet tab's "TOKENX swap" card, each of which is built + proven in the
 * connected browser wallet and submitted via the balancer (which pays the DUST fee):
 *
 *   mintShielded   — mint private (ZSwap) TOKENX to the wallet
 *   mintUnshielded — mint public (UTXO) TOKENX to the wallet
 *   unshield       — spend a shielded TOKENX coin, receive unshielded
 *   shield         — spend unshielded TOKENX, receive shielded
 *
 * The operator deploys the swap contract lazily (GET /api/tokenswap/config) and the
 * frontend serves the tokenswap ZK keys (vite zkArtifacts). Proving + balancing take a
 * while, so this test runs with a generous budget.
 */

// The shield DEPOSIT self-submits and first provisions the wallet's DUST (fund unshielded
// NIGHT → register → accrue), which is slow — so ops get a generous budget.
const OP_TIMEOUT = 600_000;

/** Click a swap op button and wait for its terminal state (✓ status or .buy__err). The
    swap amount is fixed in the UI (no input), so `amount` is only filled if a field exists. */
async function runOp(page: import("@playwright/test").Page, label: RegExp, amount: number) {
  const amtField = page.locator('input[type="number"]');
  if (await amtField.count()) await amtField.last().fill(String(amount));
  await page.getByRole("button", { name: label }).first().click();
  await page.waitForFunction(
    () => {
      const ok = Array.from(document.querySelectorAll(".action-status")).some((e) => /✓/.test(e.textContent || ""));
      const err = Array.from(document.querySelectorAll(".buy__err")).some((e) => (e.textContent || "").trim().length > 0);
      return ok || err;
    },
    undefined,
    { timeout: OP_TIMEOUT },
  );
  const ok = await page.locator(".action-status").filter({ hasText: "✓" }).first().textContent().catch(() => null);
  const err = await page.locator(".buy__err").first().textContent().catch(() => null);
  return { ok: ok?.trim() ?? null, err: err?.trim() ?? null };
}

test("TOKENX faucet: mint shielded + mint unshielded + unshield via the balancer", async ({ page }) => {
  test.setTimeout(20 * 60_000);

  await page.goto("/");

  // Connect the local dev wallet (generates + funds a seed; syncs to the node).
  await page.getByRole("button", { name: /Connect wallet/i }).click();
  await page.getByRole("button", { name: /Local dev wallet/i }).click();
  await page.waitForFunction(() => !/Connecting…/.test(document.body.innerText), undefined, { timeout: 120_000 });
  await page.waitForTimeout(2_000);

  // Faucet tab → the TOKENX swap card.
  await page.getByRole("tab", { name: /Faucet/i }).click();
  await expect(page.getByText("TOKENX swap")).toBeVisible();

  // 1) Mint shielded + unshielded (self-contained; the contract mints + creates the output).
  const ms = await runOp(page, /^Mint shielded/i, 1000);
  console.log("mintShielded:", ms.ok ?? ms.err);
  expect(ms.ok, `mintShielded failed: ${ms.err}`).toContain("✓");

  const mu = await runOp(page, /^Mint unshielded/i, 1000);
  console.log("mintUnshielded:", mu.ok ?? mu.err);
  expect(mu.ok, `mintUnshielded failed: ${mu.err}`).toContain("✓");

  // Let the wallet sync the freshly-minted coins before swapping them.
  await page.waitForTimeout(20_000);

  // 2) Unshield (spend a shielded coin → receive unshielded). Shielded input → ZK-proof
  //    authorized, so it submits cleanly via the balancer.
  const un = await runOp(page, /^Unshield/i, 500);
  console.log("unshield:", un.ok ?? un.err);
  expect(un.ok, `unshield failed: ${un.err}`).toContain("✓");
});

/**
 * SHIELD as a 2-step escrow (depositForShield → claimShield), unshielded → shielded:
 *   deposit — SELF-SUBMITS (the balancer drops user unshielded-spend signatures, so the
 *             wallet pays its own DUST + signs + submits via submitCallTx). The wallet has
 *             no DUST, so the operator first provisions it by seed (fund unshielded NIGHT →
 *             register for dust generation → accrue). This is the only unshielded spend.
 *   claim   — reveals the secret; a signature-free shielded mint that rides the balancer.
 * Slow: the deposit's dust provisioning takes a minute or two.
 */
test("TOKENX shield: 2-step deposit→claim (self-submit deposit + balancer claim)", async ({ page }) => {
  test.setTimeout(20 * 60_000);

  await page.goto("/");
  await page.getByRole("button", { name: /Connect wallet/i }).click();
  await page.getByRole("button", { name: /Local dev wallet/i }).click();
  await page.waitForFunction(() => !/Connecting…/.test(document.body.innerText), undefined, { timeout: 120_000 });
  await page.waitForTimeout(2_000);
  await page.getByRole("tab", { name: /Faucet/i }).click();
  await expect(page.getByText("TOKENX swap")).toBeVisible();

  // Mint unshielded TOKENX (the thing we'll shield), then let the wallet sync it.
  const mu = await runOp(page, /^Mint unshielded/i, 1000);
  console.log("mintUnshielded:", mu.ok ?? mu.err);
  expect(mu.ok, `mintUnshielded failed: ${mu.err}`).toContain("✓");
  await page.waitForTimeout(20_000);

  // Step 1: deposit (self-submit; provisions DUST + spends the unshielded TOKENX into escrow).
  const dep = await runOp(page, /Deposit/i, 1000);
  console.log("deposit:", dep.ok ?? dep.err);
  expect(dep.ok, `deposit failed: ${dep.err}`).toContain("✓");

  // Step 2: claim (reveal the secret → mint the escrowed shielded TOKENX, via the balancer).
  await page.waitForTimeout(10_000);
  const clm = await runOp(page, /Claim/i, 1000);
  console.log("claim:", clm.ok ?? clm.err);
  expect(clm.ok, `claim failed: ${clm.err}`).toContain("✓");
});
