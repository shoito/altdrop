import { defineConfig } from '@playwright/test'
import { ALICE, asUser } from './helpers/auth.js'

// E2E config (docs/design/cicd.md §3.2). Targets the built server on :8787
// (dashboard) and :8788 (site serving, §8) with fake-gcs-server on :4443
// (compose.e2e.yaml).

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  use: {
    baseURL: 'http://localhost:8787',
    extraHTTPHeaders: asUser(ALICE),
    trace: 'retain-on-failure',
  },
  globalSetup: './global-setup.ts',
  webServer: {
    command: 'pnpm --filter @altdrop/server start',
    url: 'http://localhost:8787/healthz',
    reuseExistingServer: !process.env.CI,
    env: {
      PORT: '8787',
      NODE_ENV: 'test',
      GCS_BUCKET: 'altdrop-e2e-sites',
      STORAGE_EMULATOR_HOST: 'http://localhost:4443',
      AUTH_MODE: 'emulate',
      DEV_USER_EMAIL: 'alice@example.com',
      ADMIN_EMAILS: 'admin@example.com',
      PUBLIC_ORIGIN: 'http://localhost:8787',
      SITES_ORIGIN: 'http://localhost:8788',
      SITES_PORT: '8788',
    },
  },
})
