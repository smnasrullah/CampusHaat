import { defineConfig, devices } from '@playwright/test';
import { API_PORT, BASE_URL, EMAIL_API_PORT, EMAIL_BASE_URL, EMAIL_WEB_PORT, EXTERNAL, WEB_PORT } from './support/env.ts';

const CI = !!process.env.CI;
const emailEnv = { E2E_API_PORT: String(EMAIL_API_PORT), E2E_WEB_PORT: String(EMAIL_WEB_PORT), E2E_VERIFICATION_METHODS: 'totp,email_otp' };
// scripts/visual-docker.mjs: the browser runs in the Playwright Linux image and reaches this machine's localhost
const wsEndpoint = process.env.E2E_BROWSER_WS;

export default defineConfig({
  outputDir: './test-results',
  fullyParallel: false,
  // each worker bootstraps its own admin; the specs share one database but only touch what they created
  workers: Number(process.env.E2E_WORKERS ?? 2),
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  timeout: 180_000,
  expect: {
    timeout: 15_000,
    toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled', caret: 'hide' },
  },
  reporter: CI ? [['list'], ['html', { open: 'never' }], ['github']] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    serviceWorkers: 'block',
    timezoneId: 'Asia/Dhaka',
    actionTimeout: 20_000,
    connectOptions: wsEndpoint ? { wsEndpoint, exposeNetwork: '<loopback>' } : undefined,
  },
  projects: [
    // VERIFICATION_METHODS=totp, as shipped: Gmail codes are built but switched off
    { name: 'flows', testDir: './tests', grepInvert: /@email-otp/, use: { ...devices['Desktop Chrome'] } },
    // tests tagged @email-otp: the same database and outbox through a second API with Gmail codes on (totp,email_otp)
    ...(EMAIL_BASE_URL ? [{ name: 'email-otp', testDir: './tests', grep: /@email-otp/, use: { ...devices['Desktop Chrome'], baseURL: EMAIL_BASE_URL } }] : []),
    // pixels depend on the OS's font rendering: baselines are made and checked in the Playwright Linux image only
    { name: 'visual', testDir: './visual', use: { ...devices['Desktop Chrome'] }, snapshotPathTemplate: '{testDir}/__screenshots__/{arg}{ext}' },
  ],
  webServer: EXTERNAL
    ? undefined
    : [
        { command: 'node scripts/api-server.mjs', url: `http://127.0.0.1:${API_PORT}/health`, timeout: 180_000, reuseExistingServer: false, stdout: 'ignore', stderr: 'pipe' },
        { command: 'node scripts/web-server.mjs', url: `http://localhost:${WEB_PORT}`, timeout: 240_000, reuseExistingServer: false, stdout: 'ignore', stderr: 'pipe' },
        // started one after the other: the migrations have run and the build exists by now
        { command: 'node scripts/api-server.mjs', url: `http://127.0.0.1:${EMAIL_API_PORT}/health`, timeout: 180_000, reuseExistingServer: false, stdout: 'ignore', stderr: 'pipe', env: emailEnv },
        { command: 'node scripts/web-server.mjs', url: `http://localhost:${EMAIL_WEB_PORT}`, timeout: 60_000, reuseExistingServer: false, stdout: 'ignore', stderr: 'pipe', env: { ...emailEnv, E2E_SKIP_BUILD: '1' } },
      ],
});
