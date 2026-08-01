// Single source of truth for the E2E stack's connection info. The ports and
// the bucket name are referenced by playwright.config.ts (webServer.env),
// global-setup.ts and the test helpers, so they are defined only here.

import { ADMIN, ALICE } from './auth.js'

/** Dashboard origin (§8). */
export const BASE_URL = 'http://localhost:8787'
/** Site-serving origin (§8); SiteSummary.url points here. */
export const SITES_URL = 'http://localhost:8788'
/** fake-gcs-server, started by compose.e2e.yaml. */
export const GCS_URL = 'http://localhost:4443'
export const BUCKET = 'altdrop-e2e-sites'

/** Env for the server process Playwright starts (AUTH_MODE=emulate). */
export function serverEnv(): Record<string, string> {
  return {
    PORT: new URL(BASE_URL).port,
    NODE_ENV: 'test',
    GCS_BUCKET: BUCKET,
    STORAGE_EMULATOR_HOST: GCS_URL,
    AUTH_MODE: 'emulate',
    DEV_USER_EMAIL: ALICE,
    ADMIN_EMAILS: ADMIN,
    PUBLIC_ORIGIN: BASE_URL,
    SITES_ORIGIN: SITES_URL,
    SITES_PORT: new URL(SITES_URL).port,
  }
}
