import { test, expect, type Page } from "@playwright/test";

/**
 * Headless-browser tests for the redesigned buyer-first presale page, driven against
 * the LIVE stack (`bun run dev`: midnight node/indexer/proof + the harness intermediary
 * on :3340 + the balancing-adapter batcher on :3334 + this dashboard on :10599).
 *
 *  1. Structure — fast, read-only (the Explore detail/buy panel, status badge, logs drawer).
 *  2. Buyer path — prepurchase tickets → a committed holding appears.
 *  3. Operator lifecycle (released) — deploy + seed via the API, then drive the operator
 *     "Start 90% flow" and withdraw the vault — both inside the Explore panel's Advanced
 *     disclosures for the active contract.
 *  4. Locked (pump.fun) mode — withdraw stays disabled.
 *
 * The single buyer-facing view is Explore (default tab): a presale list + one merged
 * detail/prepurchase panel. Operator/test controls live behind contextual "Advanced"
 * disclosures, so the tests expand the relevant section first. Stable selectors kept:
 * the `.badge` status element (Open/Locked), the "Start 90% flow" and "Withdraw vault"
 * buttons, and "Connected".
 */

const HARNESS = "http://localhost:3340";

/** Expand a contextual "Advanced" disclosure by its summary label. */
async function openAdvanced(page: Page, label: string) {
  const summary = page.getByRole("button", { name: new RegExp(label, "i") });
  await summary.first().click();
}

test.describe("Presale page — structure & data contract", () => {
  test("loads, connects to the harness, shows the presale + buy panel", async ({ page }) => {
    const fatal: string[] = [];
    page.on("pageerror", (e) => fatal.push(`pageerror: ${e.message}`));
    await page.goto("/");
    await expect(page.getByText("Connected").first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Harness not connected")).toHaveCount(0);
    // Buy panel + its quantity field are the headline buyer affordance.
    await expect(page.getByLabel("Ticket quantity")).toBeVisible();
    // Logs drawer toggle.
    await expect(page.getByRole("button", { name: "Logs" })).toBeVisible();
    expect(fatal, `uncaught page errors:\n${fatal.join("\n")}`).toEqual([]);
  });

  test("status badge reads Open or Locked", async ({ page }) => {
    await page.goto("/");
    const badge = page.locator(".badge").first();
    await expect(badge).toBeVisible({ timeout: 20_000 });
    await expect(badge).toHaveText(/(Open|Locked)/);
  });

  test("the header section tabs switch the main content", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Connected").first()).toBeVisible({ timeout: 20_000 });
    // Explore (default) shows the merged detail/prepurchase panel with the buy field.
    await expect(page.getByLabel("Ticket quantity")).toBeVisible();
    // My Presales shows the holdings + the "Deploy a presale" creator card.
    await page.getByRole("tab", { name: "My Presales" }).click();
    await expect(page.getByText("Deploy a presale")).toBeVisible();
    await expect(page.getByRole("button", { name: /Deploy presale/ })).toBeVisible();
    // How it works shows the lifecycle.
    await page.getByRole("tab", { name: "How it works" }).click();
    await expect(page.getByText("How the presale works")).toBeVisible();
  });

  test("the operator Start-90%-flow + Withdraw controls live behind Advanced", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Connected").first()).toBeVisible({ timeout: 20_000 });
    // Hidden by default…
    await expect(page.getByRole("button", { name: "Start 90% flow" })).toHaveCount(0);
    // …revealed by the contextual Advanced disclosures.
    await openAdvanced(page, "Operator tools");
    await expect(page.getByRole("button", { name: "Start 90% flow" })).toBeVisible();
    await openAdvanced(page, "Sale settings");
    await expect(page.getByRole("button", { name: /Withdraw vault/ })).toBeVisible();
  });
});

// SKIPPED pending the chain-only e2e rewrite (Phase 5). These assume the removed
// harness "commit" flow + that getState surfaces the harness's active contract +
// pending offers. The chain-only buyer path is proven (gate-free in-browser buy →
// "Bought") and will be re-encoded as a chain-only spec in Phase 5; the operator
// lifecycle moves to Node tests against the operator service (Phase 2/5).
test.describe.skip("Buyer path", () => {
  test("prepurchase tickets → a committed holding appears", async ({ page }) => {
    test.setTimeout(300_000);
    const dep = await page.request.post(`${HARNESS}/api/deploy`, {
      data: { price: 10, target: 100, nightReleased: true, tokenName: "ORANGE" },
      timeout: 220_000,
    });
    expect(dep.ok(), `deploy: ${dep.status()}`).toBeTruthy();

    await page.goto("/");
    await expect(page.getByText("Connected").first()).toBeVisible({ timeout: 20_000 });

    await page.getByLabel("Ticket quantity").fill("4");
    await page.getByRole("button", { name: /shielded ZSwap/ }).click();
    // Pre-90% the offer is committed (pending) — surfaced as a committed holding.
    await expect(page.getByText(/Committed/).first()).toBeVisible({ timeout: 200_000 });
  });
});

test.describe.skip("Operator lifecycle (released → batch → lock → withdraw)", () => {
  test("Start-90%-flow drives the exchange to lock; the owner then withdraws", async ({ page }) => {
    test.setTimeout(560_000);
    const dep = await page.request.post(`${HARNESS}/api/deploy`, {
      data: { price: 10, target: 6, nightReleased: true, tokenName: "MANGO" },
      timeout: 220_000,
    });
    expect(dep.ok(), `deploy: ${dep.status()}`).toBeTruthy();
    const bat = await page.request.post(`${HARNESS}/api/wallets/batch`, {
      data: { count: 2, minTickets: 3, maxTickets: 3 },
      timeout: 290_000,
    });
    expect(bat.ok(), `wallets/batch: ${bat.status()}`).toBeTruthy();
    const ob = await page.request.post(`${HARNESS}/api/offers/build`, { data: {}, timeout: 180_000 });
    expect(ob.ok(), `offers/build: ${ob.status()}`).toBeTruthy();

    await page.goto("/");
    await expect(page.getByText("Connected").first()).toBeVisible({ timeout: 20_000 });

    // Operator tools (inside the Explore panel's Advanced) → Start 90% flow.
    await openAdvanced(page, "Operator tools");
    await expect(page.getByText(/2 pending/).first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Start 90% flow" }).click();
    // 6 sold == target 6 → sale locks.
    await expect(page.locator(".badge").first()).toHaveText(/Locked/, { timeout: 220_000 });

    // Sale settings (inside the Explore panel's Advanced) → Withdraw vault.
    await openAdvanced(page, "Sale settings");
    const wbtn = page.getByRole("button", { name: /Withdraw vault/ });
    await expect(wbtn).toBeEnabled({ timeout: 30_000 });
    await wbtn.click();
    // Withdraw is a real ZK proof + submit; under a contended proof server it can run
    // well past 200s (the client request itself allows 600s). Give the success text room.
    await expect(page.getByText(/Withdrew .* NIGHT/)).toBeVisible({ timeout: 320_000 });
  });
});

test.describe.skip("Locked (pump.fun) mode", () => {
  test("withdraw is disabled when NIGHT is locked", async ({ page }) => {
    test.setTimeout(260_000);
    const dep = await page.request.post(`${HARNESS}/api/deploy`, {
      data: { price: 10, target: 6, nightReleased: false, tokenName: "PUMP" },
      timeout: 220_000,
    });
    expect(dep.ok(), `deploy: ${dep.status()}`).toBeTruthy();
    await page.goto("/");
    await expect(page.getByText("Connected").first()).toBeVisible({ timeout: 20_000 });
    await openAdvanced(page, "Sale settings");
    await expect(page.getByRole("button", { name: /Withdraw vault/ })).toBeDisabled();
    await expect(page.getByText(/pump\.fun mode/i)).toBeVisible();
  });
});
