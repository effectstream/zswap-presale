import { test, expect } from "@playwright/test";

/**
 * Headless-browser tests for the buyer-first presale page, driven against the LIVE stack
 * (`bun run dev`: midnight node/indexer/proof + the operator/intermediary on :3340 + the
 * balancing-adapter batcher on :3334 + this dashboard on :10599). The dashboard proxies
 * /api → the operator and /sync → the sync-node, so the tests use those relative paths.
 *
 *  1. Structure — fast, read-only (the Explore detail/buy panel, status badge, and the
 *     "Sale settings" popup with the chain details + owner withdrawal).
 *  2. Buyer path (chain-only) — connect a local wallet, faucet NIGHT, and self-serve a
 *     real NIGHT→TOKENX ZSwap against a gate-free sale → "Bought".
 *
 * The operator lifecycle (90% batch → lock → withdraw, both NIGHT modes, cancel) is
 * covered by the Node tests (packages/tests/stm/lifecycle.test.ts) on real on-chain state.
 *
 * The single buyer-facing view is Explore (default tab): a presale list + one merged
 * detail/prepurchase panel. The operator simulation tools and the Logs drawer have been
 * removed from the UI; the raw chain details + owner withdrawal open in a "Sale settings"
 * popup. Stable selectors: the `.badge` status element (Open/Locked), the connected dot
 * (`.conn__dot--ok`), and the "Sale settings" trigger + its dialog.
 */

test.describe("Presale page — structure & data contract", () => {
  test("loads, connects to the harness, shows the presale + buy panel", async ({ page }) => {
    const fatal: string[] = [];
    page.on("pageerror", (e) => fatal.push(`pageerror: ${e.message}`));
    await page.goto("/");
    await expect(page.locator(".conn__dot--ok")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Harness not connected")).toHaveCount(0);
    // Buy panel + its quantity field are the headline buyer affordance.
    await expect(page.getByLabel("Ticket quantity")).toBeVisible();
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
    await expect(page.locator(".conn__dot--ok")).toBeVisible({ timeout: 20_000 });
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

  test("operator tools are gone; Sale settings open the details popup", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".conn__dot--ok")).toBeVisible({ timeout: 20_000 });
    // The operator simulation + manual 90% batch were removed from the UI entirely.
    await expect(page.getByRole("button", { name: /Operator tools/i })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Start 90% flow" })).toHaveCount(0);
    // Chain details + the owner withdrawal stay hidden until the Sale settings popup opens.
    await expect(page.getByRole("button", { name: /Withdraw/ })).toHaveCount(0);
    await page.getByRole("button", { name: /Sale settings/i }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Withdraw/ })).toBeVisible();
    // Escape dismisses the popup.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});

// The operator lifecycle these two blocks used to drive end-to-end through the UI
// ("Start 90% flow" → lock → withdraw; Locked-mode withdraw-disabled) is now covered far
// better by the Node lifecycle tests (packages/tests/stm/lifecycle.test.ts), which
// assert on real on-chain state across a multi-batch series, cancel, and both withdraw
// modes — so those e2e blocks are removed rather than rewritten. What remains here is
// the one thing only a browser can prove: a buyer self-serving their own ZSwap.
test.describe("Buyer path (chain-only)", () => {
  test("connect a local wallet, faucet NIGHT, and buy a gate-free presale", async ({ page }) => {
    test.setTimeout(560_000);

    // A buyer can build + prove + submit their OWN NIGHT→TOKENX ZSwap in the browser
    // only when the sale is gate-free (pre-90% gated sales hold the intermediary secret
    // and settle via the operator batch — covered by the Node tests). With base-unit
    // amounts a gate-free sale needs an explicit threshold90:0 (90% of any N>0 is now a
    // large base-unit value, not 0). Deploy via the operator API.
    const dep = await page.request.post("/api/deploy", {
      data: { price: 10, target: 1, threshold90: 0, nightReleased: true, tokenName: "ORANGE" },
      timeout: 300_000,
    });
    expect(dep.ok(), `deploy: ${dep.status()}`).toBeTruthy();
    const { contractAddress } = (await dep.json()) as { contractAddress: string };
    // The API deploy doesn't auto-track (only the UI deploy form does) — register it
    // with the sync-node so it surfaces in the Explore list.
    const trk = await page.request.post("/sync/api/contracts", {
      data: { address: contractAddress },
      timeout: 30_000,
    });
    expect(trk.ok(), `track: ${trk.status()}`).toBeTruthy();

    await page.goto("/");
    await expect(page.locator(".conn__dot--ok")).toBeVisible({ timeout: 20_000 });

    // 1) Connect the local dev wallet (header). Bringing up the heavy wallet facade
    //    takes a while — we confirm "connected" via the faucet button enabling below.
    await page.getByRole("button", { name: "Connect wallet" }).click();
    await page.getByRole("button", { name: "Local dev wallet" }).click();

    // 2) Faucet NIGHT to the connected wallet (undeployed dev faucet). The fund button
    //    is disabled until the wallet is connected, so its enabling = connected.
    await page.getByRole("tab", { name: "Faucet" }).click();
    const fundBtn = page.getByRole("button", { name: /Fund my wallet/ });
    await expect(fundBtn).toBeEnabled({ timeout: 120_000 });
    await fundBtn.click();
    await expect(page.getByText(/Sent .* NIGHT|Funded . wallet balance/)).toBeVisible({ timeout: 30_000 });
    // The success text fires on submit; give the faucet NIGHT time to land + sync into
    // the browser wallet before the buy spends it (with change).
    await page.waitForTimeout(30_000);

    // 3) Select the gate-free ORANGE sale in Explore and buy 1 ticket.
    await page.getByRole("tab", { name: "Explore" }).click();
    await page.locator(".explore__item").filter({ hasText: "ORANGE" }).first().click();
    await page.getByLabel("Ticket quantity").fill("1");
    const buyBtn = page.getByRole("button", { name: /shielded ZSwap/ });
    await expect(buyBtn).toBeEnabled({ timeout: 30_000 });
    await buyBtn.click();
    // The buy is built, proved and submitted in the browser — give the ZK proof + block
    // ample room (a contended proof server can push this well past 200s).
    await expect(page.getByText(/Bought 1 ORANGE/)).toBeVisible({ timeout: 320_000 });
  });

  test("pre-90% gated → commit a proved offer (POST /api/offers, settles at 90%)", async ({ page }) => {
    test.setTimeout(560_000);

    // A GATED sale (target 10 → threshold90 9): a buyer can't self-serve (the gate needs
    // the intermediary secret), so the browser builds + proves its OWN offer and POSTs it;
    // the operator settles it at the 90% batch. Here we verify the commit path end-to-end.
    const dep = await page.request.post("/api/deploy", {
      data: { price: 10, target: 10, nightReleased: true, tokenName: "GATED" },
      timeout: 300_000,
    });
    expect(dep.ok(), `deploy: ${dep.status()}`).toBeTruthy();
    const { contractAddress } = (await dep.json()) as { contractAddress: string };
    const trk = await page.request.post("/sync/api/contracts", { data: { address: contractAddress }, timeout: 30_000 });
    expect(trk.ok(), `track: ${trk.status()}`).toBeTruthy();

    await page.goto("/");
    await expect(page.locator(".conn__dot--ok")).toBeVisible({ timeout: 20_000 });

    // Connect + faucet (same as the buyer path).
    await page.getByRole("button", { name: "Connect wallet" }).click();
    await page.getByRole("button", { name: "Local dev wallet" }).click();
    await page.getByRole("tab", { name: "Faucet" }).click();
    const fundBtn = page.getByRole("button", { name: /Fund my wallet/ });
    await expect(fundBtn).toBeEnabled({ timeout: 120_000 });
    await fundBtn.click();
    await expect(page.getByText(/Sent .* NIGHT|Funded . wallet balance/)).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(30_000);

    // Select the gated sale; the buy button reads "Commit (Your funds will not be lost)".
    await page.getByRole("tab", { name: "Explore" }).click();
    await page.locator(".explore__item").filter({ hasText: "GATED" }).first().click();
    await page.getByLabel("Ticket quantity").fill("2");
    const commitBtn = page.getByRole("button", { name: /Commit/ });
    await expect(commitBtn).toBeEnabled({ timeout: 30_000 });
    await commitBtn.click();
    // The offer is built + proved in the browser, then POSTed — give the ZK proof room.
    await expect(page.getByText(/Committed 2 GATED/)).toBeVisible({ timeout: 320_000 });
  });
});
