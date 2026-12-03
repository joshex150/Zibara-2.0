import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: 'list',
  timeout: 120_000,
  // Seeds the e2e admin and category into the e2e database.
  globalSetup: './tests/support/global-setup.ts',
  use: {
    baseURL: 'http://127.0.0.1:3101',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command:
      'NEXT_PUBLIC_E2E_TEST_MODE=1 E2E_TEST_MODE=1 npx next dev --hostname 127.0.0.1 --port 3101',
    url: 'http://127.0.0.1:3101',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      NEXT_PUBLIC_E2E_TEST_MODE: '1',
      E2E_TEST_MODE: '1',
      NEXT_DIST_DIR: '.next-e2e',
      MAIL_WORKER_ENABLED: '1',
      // Its own database, so test orders and contacts never touch real data.
      MONGODB_URI: process.env.E2E_MONGODB_URI || 'mongodb://127.0.0.1:27017/zibara_e2e',
      NEXTAUTH_URL: 'http://127.0.0.1:3101',
      NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1:3101',
      NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET || 'zibara-e2e-secret-zibara-e2e-secret',
      E2E_ARTIFACT_DIR: '.test-artifacts',
      // Checkout only offers a gateway that has a key. Test mode never calls it.
      FLUTTERWAVE_SECRET_KEY: 'e2e-not-a-real-key',
      FLUTTERWAVE_SECRET_HASH: 'e2e-not-a-real-hash',
      EMAIL_FROM: 'ZIBARASTUDIO <orders@zibara.test>',
      OWNER_ALERT_EMAIL: 'owner@zibara.test',
    },
  },
});
