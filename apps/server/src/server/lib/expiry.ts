import { DAY_MS, DEFAULT_EXPIRY_DAYS, MAX_EXPIRY_FROM_NOW_DAYS } from '@altdrop/shared/limits'

/** expires-at for a newly created site: now + 30 days. */
export function initialExpiresAt(now: Date): string {
  return new Date(now.getTime() + DEFAULT_EXPIRY_DAYS * DAY_MS).toISOString()
}

/**
 * expires-at after a redeploy: at least now + 30 days, but never earlier than
 * the expiry the owner already extended to (ADR-0024).
 */
export function redeployedExpiry(currentExpiresAt: string, now: Date): string {
  const fresh = initialExpiresAt(now)
  return Date.parse(currentExpiresAt) > Date.parse(fresh) ? currentExpiresAt : fresh
}

/**
 * Extend the current expiry by `extendDays`, capped at now + 90 days.
 * The cap is relative to "now", not to the current expiry.
 */
export function computeExtendedExpiry(
  currentExpiresAt: string,
  extendDays: number,
  now: Date,
): string {
  const target = Date.parse(currentExpiresAt) + extendDays * DAY_MS
  const cap = now.getTime() + MAX_EXPIRY_FROM_NOW_DAYS * DAY_MS
  return new Date(Math.min(target, cap)).toISOString()
}
