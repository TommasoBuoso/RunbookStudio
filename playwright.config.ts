import { defineConfig } from '@playwright/test';

const port = Number(process.env.PLAYWRIGHT_PORT || 1420);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests/ui',
  fullyParallel: true,
  workers: 2,
  retries: process.env.CI ? 1 : 0,
  expect: { timeout: process.env.CI ? 10000 : 5000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL, channel: 'msedge', headless: true, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: {
    command: `bun ./node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
  },
});
