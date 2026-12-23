import { z } from 'zod'
import { MAX_EXPIRY_FROM_NOW_DAYS, MAX_TITLE_LENGTH } from './limits.js'
import type { SiteState } from './meta-keys.js'

// Request schemas shared between the Hono API (zValidator) and tests.
// NOTE: zipBytes > MAX_ZIP_BYTES is checked in the handler (413), not here (400).

export const createSiteSchema = z.object({
  title: z.string().min(1).max(MAX_TITLE_LENGTH).optional(),
  zipBytes: z.number().int().positive(),
})
export type CreateSiteInput = z.infer<typeof createSiteSchema>

export const redeploySchema = z.object({
  zipBytes: z.number().int().positive(),
})
export type RedeployInput = z.infer<typeof redeploySchema>

export const extendSchema = z.object({
  extendDays: z.number().int().min(1).max(MAX_EXPIRY_FROM_NOW_DAYS),
})
export type ExtendInput = z.infer<typeof extendSchema>

export const listQuerySchema = z.object({
  scope: z.enum(['mine', 'all']).default('mine'),
})
export type ListQuery = z.infer<typeof listQuerySchema>

/** Shape returned by the sites API and rendered by the SPA. */
export interface SiteSummary {
  siteId: string
  /** Absolute URL on the site-serving origin: `${SITES_ORIGIN}/s/{siteId}/`. */
  url: string
  title: string
  owner: string
  createdAt: string
  expiresAt: string
  sizeBytes: number
  fileCount: number
  state: SiteState
}

/** Header required on every mutating API request (CSRF guard). */
export const CSRF_HEADER = 'x-altdrop-requested'
/** Header carrying the emulated user email when AUTH_MODE=emulate. */
export const DEV_USER_HEADER = 'x-dev-user'
