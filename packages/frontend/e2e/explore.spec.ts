import { expect, test } from "@playwright/test";

// Explore is the single buyer-facing view: a list of every presale the node tracks
// (boot contract + auto-tracked-on-deploy ones) + a merged detail/buy panel. There's
// no manual "track" input anymore — deploying a presale auto-registers it.
test.describe("Explore — multi-presale list", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Connected").first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole("tab", { name: "Explore" }).click();
  });

  test("lists tracked presales", async ({ page }) => {
    // At least the boot contract is always present; rows show name + progress + status.
    await expect(page.locator(".explore__item").first()).toBeVisible({ timeout: 20_000 });
    expect(await page.locator(".explore__item").count()).toBeGreaterThanOrEqual(1);
    // No manual track input.
    await expect(page.locator("#track-addr")).toHaveCount(0);
  });

  test("selecting a presale renders its detail + buy panel", async ({ page }) => {
    await page.locator(".explore__item").first().click();
    await expect(page.locator(".pcard__name").first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Token price")).toBeVisible();
    await expect(page.getByText("Total supply")).toBeVisible();
    await expect(page.getByLabel("Ticket quantity")).toBeVisible();
  });
});
