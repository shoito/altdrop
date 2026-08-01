import type { SiteMeta } from '@altdrop/shared/meta-keys'

// Map-based TTL cache for serving metadata (§3.6). `null` caches "absent";
// `undefined` from get() means a cache miss.

export class MetaCache {
  private readonly entries = new Map<string, { value: SiteMeta | null; expiresAt: number }>()

  constructor(
    private readonly ttlMs = 60_000,
    private readonly clock: () => number = Date.now,
  ) {}

  get(siteId: string): SiteMeta | null | undefined {
    const entry = this.entries.get(siteId)
    if (!entry) return undefined
    if (entry.expiresAt <= this.clock()) {
      this.entries.delete(siteId)
      return undefined
    }
    return entry.value
  }

  set(siteId: string, value: SiteMeta | null): void {
    this.entries.set(siteId, { value, expiresAt: this.clock() + this.ttlMs })
  }

  invalidate(siteId: string): void {
    this.entries.delete(siteId)
  }
}
