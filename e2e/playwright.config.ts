import { defineConfig, devices } from '@playwright/test';
import { API_PORT, BASE_URL, EXTERNAL, WEB_PORT } from './support/env.ts';

const CI = !!process.env.CI;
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
    { name: 'flows', testDir: './tests', use: { ...devices['Desktop Chrome'] } },
    // pixels depend on the OS's font rendering: baselines are made and checked in the Playwright Linux image only
    { name: 'visual', testDir: './visual', use: { ...devices['Desktop Chrome'] }, snapshotPathTemplate: '{testDir}/__screenshots__/{arg}{ext}' },
  ],
  webServer: EXTERNAL
    ? undefined
    : [
        { command: 'node scripts/api-server.mjs', url: `http://127.0.0.1:${API_PORT}/health`, timeout: 180_000, reuseExistingServer: false, stdout: 'ignore', stderr: 'pipe' },
        { command: 'node scripts/web-server.mjs', url: `http://localhost:${WEB_PORT}`, timeout: 240_000, reuseExistingServer: false, stdout: 'ignore', stderr: 'pipe' },
      ],
});
