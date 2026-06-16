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
    // The stack tracks at least the boot contract; this run also has a 2nd (Mango).
    await expect(items.first()).toBeVisible({ timeout: 20_000 });
    await expect(items).toHaveCount(2, { timeout: 20_000 });
    await expect(page.locator(".explore__itemname", { hasText: "Batata" })).toBeVisible();
    await expect(page.locator(".explore__itemname", { hasText: "Mango" })).toBeVisible();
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
