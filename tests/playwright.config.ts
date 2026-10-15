import { defineConfig } from "@playwright/test";

/** Run from the repository root: `bun run test:e2e`. Paths below are relative to this file. */
export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  outputDir: "../test-results",
  fullyParallel: false,
  workers: 1,
  retries: process.env["CI"] === undefined ? 0 : 2,
  timeout: 30_000,
  expect: { timeout: 5000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "../playwright-report" }]],
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
