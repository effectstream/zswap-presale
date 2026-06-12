import { defineConfig } from "@playwright/test";

/**
 * Headless e2e config for the preorder ops dashboard.
 *
 * Drives the LIVE dashboard: the Vite dev server on :10599, which proxies /api →
 * the harness on :3340 (see vite.config.ts). So the full stack must be up first:
 *
 *   bun run dev            # from the template root (boots Midnight + harness + UI)
 *   cd packages/frontend
 *   bun run test:e2e:install   # one-time: download chromium
 *   bun run test:e2e
 *
 * Tests run serially (workers: 1) because the lifecycle test mutates shared chain
 * state (it deploys a campaign, then settles + redeems it).
 */
const BASE_URL = process.env.BASE_URL ?? "http://localhost:10599";

export default defineConfig({
  testDir: "./e2e",
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    headless: true,
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
