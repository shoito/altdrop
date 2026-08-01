import { DAY_MS, DEFAULT_EXPIRY_DAYS, MAX_EXPIRY_FROM_NOW_DAYS } from '@altdrop/shared/limits'

/** expires-at for a newly created (or redeployed) site: now + 30 days. */
export function initialExpiresAt(now: Date): string {
  return new Date(now.getTime() + DEFAULT_EXPIRY_DAYS * DAY_MS).toISOString()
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
