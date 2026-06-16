import { expect, test } from "@playwright/test";

// The boot contract address (Batata) — a known-valid presale to exercise the
// track-form happy path (POST is upsert, so re-tracking returns 200).
const BOOT_ADDR = "25c768fb4c1bd7438a4a758b3093b87846ea2087d3abbbd0973adb1a3d17f662";

test.describe("Explore — multi-presale list + track input", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Connected").first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole("tab", { name: "Explore" }).click();
  });

  test("lists every tracked presale", async ({ page }) => {
    const items = page.locator(".explore__item");
    // The list is the sync-node registry (boot Batata + the tracked Mango) unioned with
    // the harness's active contract, so the exact count varies with stack state — assert
    // the two known registry entries are present rather than a fixed count.
    await expect(items.first()).toBeVisible({ timeout: 20_000 });
    expect(await items.count()).toBeGreaterThanOrEqual(2);
    // Identify the two known registry entries by their unique address prefix — token
    // names can collide across contracts (the operator may deploy several "Batata"s).
    await expect(page.getByText("25c768", { exact: false }).first()).toBeVisible(); // boot Batata
    await expect(page.getByText("419120", { exact: false }).first()).toBeVisible(); // tracked Mango
  });

  test("selecting a presale renders its detail + buy box", async ({ page }) => {
    await page.locator(".explore__item", { hasText: "Mango" }).click();
    // Detail card shows the selected campaign's identity + headline stats.
    await expect(page.locator(".pcard__name", { hasText: "Mango" })).toBeVisible();
    await expect(page.getByText("Token price")).toBeVisible();
    await expect(page.getByText("Total supply")).toBeVisible();
    // The buy box quantity field is present.
    await expect(page.getByLabel("Ticket quantity")).toBeVisible();
  });

  test("rejects a bogus address inline", async ({ page }) => {
    await page.locator("#track-addr").fill("deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef");
    await page.getByRole("button", { name: "Track" }).click();
    await expect(page.locator(".explore__track .buy__err")).toContainText(/not a deployed/i, { timeout: 20_000 });
  });

  test("accepts a valid address", async ({ page }) => {
    await page.locator("#track-addr").fill(BOOT_ADDR);
    await page.getByRole("button", { name: "Track" }).click();
    await expect(page.locator(".explore__track .action-status--ok")).toContainText(/Tracking/i, { timeout: 20_000 });
  });
});
