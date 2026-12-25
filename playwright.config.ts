import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against the local stack (scripts/local-stack.mjs) and a
 * production build of the app. See README "End-to-end tests".
 */
export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "off",
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } }, testIgnore: /operator/ },
    { name: "phone", use: { ...devices["Pixel 7"], permissions: ["geolocation"], geolocation: { latitude: 54.7782, longitude: -1.5686 } }, testMatch: /operator/ },
  ],
  webServer: {
    command: "npm run start",
    url: "http://localhost:3000",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
