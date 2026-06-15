import { test, expect } from "@playwright/test";

/**
 * Headless-browser tests for the ZSwap-presale dashboard, driven against the LIVE
 * stack (`bun run dev`: midnight node/indexer/proof + the harness intermediary on
 * :3340 + the balancing-adapter batcher on :3334 + this dashboard on :10599).
 *
 *  1. Structure — fast, read-only, state-agnostic (re-runnable).
 *  2. Lifecycle (released) — deploys via the API, then drives the "Start 90% flow"
 *     button (the intermediary executes the exchange → the balancer pays DUST +
 *     submits), reaches lock, and the owner withdraws the vault — all via the UI.
 *  3. Locked (pump.fun) mode — withdraw is disabled (NIGHT can never leave).
 */

const HARNESS = "http://localhost:3340";
const TABS = ["Deploy", "Wallets", "Exchange", "Cancel", "Withdraw"] as const;

test.describe("Presale dashboard — structure & data contract", () => {
  test("loads, connects to the harness, no console errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    await page.goto("/");
    await expect(page.getByText("Connected").first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Harness not connected")).toHaveCount(0);
    expect(errors, `console/page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("renders the 5 presale actor tabs, the Start-90%-flow button, and the withdraw button", async ({ page }) => {
    await page.goto("/");
    for (const name of TABS) await expect(page.getByRole("tab", { name })).toBeVisible();
    await page.getByRole("tab", { name: "Exchange" }).click();
    await expect(page.getByRole("button", { name: "Start 90% flow" })).toBeVisible();
    await page.getByRole("tab", { name: "Withdraw" }).click();
    await expect(page.getByRole("button", { name: /Withdraw vault/ })).toBeVisible();
  });

  test("right column is read-only presale chain state with a valid status badge", async ({ page }) => {
    await page.goto("/");
    const col = page.locator("aside.chain");
    await expect(col).toBeVisible();
    // The status badge maps the harness' "open"/"locked" → a real label (Open/Locked).
    const badge = page.locator(".badge").first();
    await expect(badge).toBeVisible({ timeout: 20_000 });
    await expect(badge).toHaveText(/^(Open|Locked)$/);
  });
});

test.describe("Presale lifecycle via the UI (released → exchange → lock → withdraw)", () => {
  test("Start-90%-flow drives the two-batcher exchange to lock; the owner then withdraws", async ({ page }) => {
    test.setTimeout(420_000);
    // ── Setup via the API: deploy (released, target 6, MANGO), fund 2 buyers x3, build offers ──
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

    // ── UI: Exchange tab → "Start 90% flow" (intermediary proves → balancer submits) ──
    await page.getByRole("tab", { name: "Exchange" }).click();
    await expect(page.getByText(/2 pending/).first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Start 90% flow" }).click();
    await expect(page.getByText(/Exchanged in \d+ block/)).toBeVisible({ timeout: 200_000 });
    // 6 sold == target 6 → sale locks (chain-column badge).
    await expect(page.locator(".badge").first()).toHaveText("Locked", { timeout: 120_000 });

    // ── UI: Withdraw tab → owner drains the vault (released + locked) ──
    await page.getByRole("tab", { name: "Withdraw" }).click();
    const wbtn = page.getByRole("button", { name: /Withdraw vault/ });
    await expect(wbtn).toBeEnabled({ timeout: 30_000 });
    await wbtn.click();
    await expect(page.getByText(/Withdrew .* NIGHT/)).toBeVisible({ timeout: 200_000 });
    await expect(page.getByRole("heading", { name: /Withdrawal history \(\d+\)/ })).toBeVisible();
  });
});

test.describe("Locked (pump.fun) mode", () => {
  test("withdraw is disabled when NIGHT is locked", async ({ page }) => {
    test.setTimeout(260_000);
    const dep = await page.request.post(`${HARNESS}/api/deploy`, {
      data: { price: 10, target: 6, nightReleased: false, tokenName: "PUMP" },
      timeout: 220_000,
    });
    expect(dep.ok(), `deploy: ${dep.status()}`).toBeTruthy();
    await page.goto("/");
    await expect(page.getByText("Connected").first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole("tab", { name: "Withdraw" }).click();
    await expect(page.getByRole("button", { name: /Withdraw vault/ })).toBeDisabled();
    await expect(page.getByText(/pump\.fun mode/i)).toBeVisible();
  });
});
