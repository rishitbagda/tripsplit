import { defineConfig, devices } from "@playwright/test";

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;

export default defineConfig({
  testDir: ".",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    launchOptions: executablePath ? { executablePath } : undefined,
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    ...(process.env.TRIPSPLIT_SCREENSHOTS ||
    process.env.TRIPSPLIT_STAGE5_SCREENSHOTS ||
    process.env.TRIPSPLIT_STAGE6_SCREENSHOTS ||
    process.env.TRIPSPLIT_STAGE6B_SCREENSHOTS ||
    process.env.TRIPSPLIT_STAGE7_SCREENSHOTS ||
    process.env.TRIPSPLIT_STAGE8_SCREENSHOTS
      ? [
          {
            name: "mobile",
            use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } },
          },
        ]
      : []),
  ],
});
