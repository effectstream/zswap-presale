import { test, expect } from "@playwright/test";

/**
 * Headless browser tests for the preorder ops dashboard, driven against the LIVE
 * stack (`bun run dev`). Two groups:
 *
 *  1. Structure & data contract — fast, read-only, state-agnostic (re-runnable).
 *     Verifies the actor-tab layout, the read-only chain column, and that the
 *     harness' string-encoded campaign state is normalized for the UI (the status
 *     badge renders a real label, not "#open"/blank).
 *
 *  2. Full lifecycle — deploys a small named campaign and drives it through the
 *     tabs (deploy → wallets → settlement → redeem), asserting the on-chain names
 *     surface and that redemption UNLOCKS once the campaign completes (status===1).
 *     Slower (real proving) and mutates shared chain state, so it runs last.
 */

const TAB_NAMES = ["Deploy", "Wallets", "Settlement", "Redeem"] as const;

test.describe("Dashboard — structure & data contract (read-only)", () => {
  test("loads, shows the title, and connects to the harness with no console errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Midnight Preorder" })).toBeVisible();
    // Harness is up → connection indicator flips to "Connected" within a poll or two.
    await expect(page.getByText("Connected").first()).toBeVisible({ timeout: 20_000 });
    // The "not connected" error banner must be absent.
    await expect(page.getByText("Harness not connected")).toHaveCount(0);

    expect(errors, `console/page errors during load:\n${errors.join("\n")}`).toEqual([]);
  });

  test("renders the four actor tabs and switches the active panel", async ({ page }) => {
    await page.goto("/");
    for (const name of TAB_NAMES) {
      await expect(page.getByRole("tab", { name })).toBeVisible();
    }

    // Default tab = Deploy (operator).
    await expect(page.getByRole("heading", { name: "Deploy Campaign" })).toBeVisible();

    await page.getByRole("tab", { name: "Wallets" }).click();
    await expect(page.getByText("Batch create buyers")).toBeVisible();

    await page.getByRole("tab", { name: "Settlement" }).click();
    await expect(page.getByRole("heading", { name: "Build Offers" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Settle", exact: true })).toBeVisible();

    await page.getByRole("tab", { name: "Redeem" }).click();
    await expect(page.getByRole("heading", { name: "Redeem", exact: true })).toBeVisible();
  });

  test("the right column is read-only chain state (funder pool + balances, no write buttons)", async ({ page }) => {
    await page.goto("/");
    const col = page.locator("aside.chain");
    await expect(col).toBeVisible();
    await expect(col.getByText("read-only")).toBeVisible();
    await expect(col.getByRole("heading", { name: "Funder pool" })).toBeVisible();
    await expect(col.getByRole("heading", { name: "Buyer balances" })).toBeVisible();
    await expect(col.getByText(/\d+\/\d+ dust-ready/)).toBeVisible();

    // The ONLY control in the read-only column is Refresh — no action buttons.
    await expect(col.getByRole("button", { name: "Refresh" })).toBeVisible();
    await expect(
      col.getByRole("button", { name: /Settle|Deploy|Create|Build offers|Redeem|Fund/i }),
    ).toHaveCount(0);
  });

  test("status badge renders a real label (string→code normalizer)", async ({ page }) => {
    await page.goto("/");
    // The chain column's Dashboard renders <StatusBadge>. The harness sends status
    // as a NAME ("open"/...); the api normalizer maps it to 0|1|2 so the badge shows
    // "Open"/"Complete"/"Failed" — never "#open" or an empty badge (the bug we fixed).
    const badge = page.locator(".badge").first();
    await expect(badge).toBeVisible({ timeout: 20_000 });
    await expect(badge).toHaveText(/^(Open|Complete|Failed)$/);
  });

  test("the actor color legend names all four actors", async ({ page }) => {
    await page.goto("/");
    const legend = page.locator(".legend");
    await expect(legend).toBeVisible();
    for (const actor of ["Operator", "Buyer", "Funder", "Contract"]) {
      await expect(legend.getByText(actor, { exact: true })).toBeVisible();
    }
  });
});

test.describe("Full lifecycle through the UI (deploy → wallets → settle → redeem)", () => {
  test("a named campaign settles and then redemption unlocks + completes", async ({ page }) => {
    test.setTimeout(360_000); // real proving for deploy + fund + settle + redeem

    const TOKEN = "Mango";
    const TICKET = "Ticket-Mango";

    await page.goto("/");
    await expect(page.getByText("Connected").first()).toBeVisible({ timeout: 20_000 });

    // ── 1. DEPLOY a small named campaign (target 2 → completes in one batch) ──
    await page.getByRole("tab", { name: "Deploy" }).click();
    await page.getByLabel("Price (NIGHT/ticket)").fill("1");
    await page.getByLabel("Target tickets").fill("2");
    await page.getByLabel("Ticket name", { exact: true }).fill(TICKET);
    await page.getByLabel("Token name", { exact: true }).fill(TOKEN);
    await page.getByRole("button", { name: /deploy/i }).click();

    // The names round-trip: deploy arg → Opaque<"string"> ledger → /api/state →
    // normalizer → UI. "Mango" appears once the new campaign is read back.
    await expect(page.getByText(TOKEN).first()).toBeVisible({ timeout: 90_000 });

    // ── 2. WALLETS: batch-create 2 buyers × 1 ticket (= target). Funded by master. ──
    await page.getByRole("tab", { name: "Wallets" }).click();
    await page.getByLabel("Count", { exact: true }).fill("2");
    await page.getByLabel("Min tickets").fill("1");
    await page.getByLabel("Max tickets").fill("1");
    await page.getByRole("button", { name: /Create 2 wallets/ }).click();
    // The batch endpoint creates AND funds before returning → "Created 2".
    await expect(page.getByText("Created 2")).toBeVisible({ timeout: 180_000 });

    // ── 3. SETTLEMENT: build offers, then settle the batch ──
    await page.getByRole("tab", { name: "Settlement" }).click();
    await page.getByRole("button", { name: /Build offers/ }).click();
    await expect(page.getByText("Built 2")).toBeVisible({ timeout: 120_000 });

    await page.getByRole("button", { name: "Settle all pending" }).click();
    await expect(page.getByText(/Settled in \d+ block/)).toBeVisible({ timeout: 180_000 });
    // settlement result shows the buyer COUNT (2), not the wallet-id array (the fix)
    await expect(page.locator(".batch--operator").getByText(/2\s+buyers/)).toBeVisible();
    // campaign flips to complete in the read-only badge
    await expect(page.locator(".badge").first()).toHaveText("Complete", { timeout: 120_000 });

    // ── 4. REDEEM: unlocked now that status === 1 (the redeem-unlock fix) ──
    await page.getByRole("tab", { name: "Redeem" }).click();
    const redeemBtn = page.getByRole("button", { name: /Redeem/ });
    await expect(redeemBtn).toBeEnabled({ timeout: 30_000 });
    await redeemBtn.click();
    await expect(page.getByText(/Redeemed in \d+ block/)).toBeVisible({ timeout: 180_000 });
    // redemption history records the batch
    await expect(page.getByRole("heading", { name: /Redemption history \(\d+\)/ })).toBeVisible();
  });
});
