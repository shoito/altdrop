import { DAY_MS } from '@altdrop/shared/limits'

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`
}

export function formatDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('ja-JP')
}

/** True when the expiry is within 3 days (used to highlight rows). */
export function isExpiringSoon(expiresAt: string, now: Date = new Date()): boolean {
  const remaining = Date.parse(expiresAt) - now.getTime()
  return remaining < 3 * DAY_MS
}
