import { defineConfig } from '@playwright/test'
import { ALICE, asUser } from './helpers/auth.js'
import { BASE_URL, serverEnv } from './helpers/env.js'

// E2E config (docs/design/cicd.md §3.2). Targets the built server on :8787
// (dashboard) and :8788 (site serving, §8) with fake-gcs-server on :4443
// (compose.e2e.yaml). All endpoints come from helpers/env.ts.

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  use: {
    baseURL: BASE_URL,
    extraHTTPHeaders: asUser(ALICE),
    trace: 'retain-on-failure',
  },
  globalSetup: './global-setup.ts',
  webServer: {
    command: 'pnpm --filter @altdrop/server start',
    url: `${BASE_URL}/healthz`,
    reuseExistingServer: !process.env.CI,
    env: serverEnv(),
  },
})
