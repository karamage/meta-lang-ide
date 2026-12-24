import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  timeout: 20_000,
  expect: { timeout: 6_000 },
  fullyParallel: true,
  // Every page runs its own model checker; more workers than this only fight for cores.
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL: "http://localhost:4173/", locale: "en-US", trace: "retain-on-failure" },
  projects: [
    { name: "chromium" },
    { name: "firefox", use: { browserName: "firefox" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  webServer: { command: "npm run preview", url: "http://localhost:4173/", reuseExistingServer: !process.env.CI },
});
