import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4185',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
    ...(process.platform === 'win32' ? { channel: 'msedge' } : {}),
    reducedMotion: 'reduce',
  },
  webServer: [{
    command: 'node e2e/download-server.mjs',
    url: 'http://127.0.0.1:4187/__test_ready',
    timeout: 30_000,
    reuseExistingServer: false,
  }, {
    env: { VITE_SUPABASE_URL: 'https://test.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'test-public-key', VITE_SENTRY_DSN: '' },
    command: (process.env.COMBUSLAB_E2E_SKIP_BUILD === '1' ? '' : 'npm run build && ') +
      'npm run preview -- --config e2e/vite.config.ts --host 127.0.0.1 --port 4185 --strictPort',
    url: 'http://127.0.0.1:4185',
    timeout: 180_000,
    reuseExistingServer: false,
  }],
})
