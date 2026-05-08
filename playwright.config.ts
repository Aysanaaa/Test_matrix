import { defineConfig, devices } from '@playwright/test';
import * as dotenv from 'dotenv';

dotenv.config();

export default defineConfig({
  testDir: './tests',

  /* Global timeout per test */
  timeout: 90_000,

  /* Timeout for each assertion (expect) */
  expect: {
    timeout: 15_000,
  },

  /* Run tests sequentially — important for shared room state */
  fullyParallel: false,

  /* Retry on CI to handle flakiness from external homeserver */
  retries: process.env.CI ? 2 : 0,

  workers: 1,

  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],

  use: {
    /* Base URL — Element Web. Override via .env */
    baseURL: process.env.BASE_URL ?? 'https://app.element.io',

    /* Run headless by default; use --headed flag to watch */
    headless: true,

    /* Capture artifacts on failure for debugging */
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure',

    /* Reasonable navigation timeout */
    navigationTimeout: 30_000,
    actionTimeout: 15_000,
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    /* Uncomment to run on additional browsers:
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },
    */
  ],

  /* Output folders */
  outputDir: 'test-results',
});
