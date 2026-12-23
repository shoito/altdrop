import { DAY_MS, MAX_EXPIRY_FROM_NOW_DAYS } from '@altdrop/shared/limits'

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`
}

/** Zero-padded local date, so date columns align character by character. */
export function formatDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Whole days left before the site is swept away, rounded up. 0 = gone. */
export function daysUntilExpiry(expiresAt: string, now: Date = new Date()): number {
  const remaining = Date.parse(expiresAt) - now.getTime()
  if (Number.isNaN(remaining)) return 0
  return Math.max(0, Math.ceil(remaining / DAY_MS))
}

/** Countdown text — the remaining time is the decision-relevant fact. */
export function formatCountdown(expiresAt: string, now: Date = new Date()): string {
  const days = daysUntilExpiry(expiresAt, now)
  if (days === 0) return '期限切れ'
  if (days === 1) return '本日まで'
  return `あと ${days} 日`
}

/** True when extending would gain less than a day (the cap is relative to now). */
export function atExpiryCap(expiresAt: string, now: Date = new Date()): boolean {
  return Date.parse(expiresAt) > now.getTime() + (MAX_EXPIRY_FROM_NOW_DAYS - 1) * DAY_MS
}

/** How loud the expiry cell is: soon = within 3 days, final = last day. */
export function expiryLevel(
  expiresAt: string,
  now: Date = new Date(),
): 'normal' | 'soon' | 'final' {
  const days = daysUntilExpiry(expiresAt, now)
  if (days <= 1) return 'final'
  if (days <= 3) return 'soon'
  return 'normal'
}
