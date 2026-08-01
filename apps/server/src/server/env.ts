import { z } from 'zod'

// Environment parsing. See docs/design/application.md §9.3.
// Fail-closed: AUTH_MODE defaults to 'iap', and emulate is rejected in production.

const rawEnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(8787),
  NODE_ENV: z.string().default('development'),
  GCS_BUCKET: z.string().min(1),
  STORAGE_EMULATOR_HOST: z.string().optional(),
  IAP_AUDIENCE: z.string().optional(),
  AUTH_MODE: z.enum(['iap', 'emulate']).default('iap'),
  DEV_USER_EMAIL: z.string().default('dev@example.com'),
  ADMIN_EMAILS: z.string().default(''),
  PUBLIC_ORIGIN: z.string().min(1),
  SITES_ORIGIN: z.url(
    'SITES_ORIGIN must be an absolute URL, e.g. https://altdrop-sites.example.com',
  ),
  SITES_PORT: z.coerce.number().int().positive().optional(),
})

export interface Env extends z.infer<typeof rawEnvSchema> {
  /** Lower-cased, trimmed list parsed from ADMIN_EMAILS. */
  adminEmails: string[]
  /** Host (with port) of SITES_ORIGIN; matched against the Host header (§8). */
  sitesHost: string
}

export function parseEnv(raw: Record<string, string | undefined>): Env {
  const parsed = rawEnvSchema.parse(raw)
  if (parsed.NODE_ENV === 'production' && parsed.AUTH_MODE === 'emulate') {
    throw new Error('AUTH_MODE=emulate is forbidden when NODE_ENV=production')
  }
  if (parsed.AUTH_MODE === 'iap' && !parsed.IAP_AUDIENCE) {
    throw new Error('IAP_AUDIENCE is required when AUTH_MODE=iap')
  }
  if (parsed.NODE_ENV === 'production' && parsed.SITES_PORT !== undefined) {
    throw new Error('SITES_PORT is local/E2E only and is forbidden when NODE_ENV=production')
  }
  const sitesUrl = new URL(parsed.SITES_ORIGIN)
  return {
    ...parsed,
    SITES_ORIGIN: sitesUrl.origin,
    sitesHost: sitesUrl.host,
    adminEmails: parsed.ADMIN_EMAILS.split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length > 0),
  }
}

export function isAdmin(env: Env, email: string): boolean {
  return env.adminEmails.includes(email.toLowerCase())
}
