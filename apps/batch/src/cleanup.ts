// Daily cleanup logic (application.md §7). Three phases, all idempotent:
//   1. delete expired sites (state=active && expired → state=deleting → delete)
//   2. GC interrupted uploads (state=uploading older than UPLOAD_GC_HOURS)
//   3. GC orphan sites/ prefixes that have no meta marker
// The meta marker is always deleted last so a crashed run resumes safely.

import { UPLOAD_GC_HOURS } from '@altdrop/shared/limits'
import {
  decodeSiteMeta,
  isExpired,
  isSiteId,
  META_PREFIX,
  SITES_PREFIX,
  STAGING_PREFIX,
  siteObjectPrefix,
} from '@altdrop/shared/meta-keys'
import {
  type ObjectInfo,
  ObjectNotFoundError,
  PreconditionFailedError,
  type StoragePort,
} from '@altdrop/storage/port'

export interface Logger {
  info(message: string, fields?: Record<string, unknown>): void
  error(message: string, fields?: Record<string, unknown>): void
}

export interface CleanupStats {
  expiredSitesDeleted: number
  staleUploadsDeleted: number
  orphanPrefixesDeleted: number
  skippedByPrecondition: number
  deletedObjects: number
  deletedBytes: number
  failures: number
}

const DELETE_CONCURRENCY = 16

async function runLimited<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next] as T
      next += 1
      await fn(item)
    }
  })
  await Promise.all(workers)
}

/**
 * Delete every object under a prefix in parallel. Individual 404s are treated
 * as success (idempotency); other errors are re-thrown after all deletes were
 * attempted, so a partial failure never blocks the remaining objects.
 */
async function deletePrefix(
  storage: StoragePort,
  prefix: string,
  stats: CleanupStats,
): Promise<void> {
  const objects = await storage.list(prefix)
  let firstError: unknown
  await runLimited(objects, DELETE_CONCURRENCY, async (obj) => {
    try {
      await storage.delete(obj.name, { ignoreNotFound: true })
      stats.deletedObjects += 1
      stats.deletedBytes += obj.size
    } catch (err) {
      firstError ??= err
    }
  })
  if (firstError !== undefined) throw firstError
}

async function deleteMetaMarker(
  storage: StoragePort,
  obj: ObjectInfo,
  stats: CleanupStats,
): Promise<void> {
  await storage.delete(obj.name, { ignoreNotFound: true })
  stats.deletedObjects += 1
  stats.deletedBytes += obj.size
}

function siteIdOfMeta(obj: ObjectInfo): string | null {
  const siteId = obj.name.slice(META_PREFIX.length)
  return isSiteId(siteId) ? siteId : null
}

/**
 * Move a marker to state=deleting with a precondition, so a concurrent run,
 * extension or finalize and this deletion can never both proceed. Returns
 * false when someone else changed the site since it was listed.
 */
async function claimForDeletion(
  storage: StoragePort,
  obj: ObjectInfo,
  siteId: string,
  logger: Logger,
  stats: CleanupStats,
): Promise<boolean> {
  try {
    await storage.setMetadata(
      obj.name,
      { state: 'deleting' },
      { ifMetagenerationMatch: obj.metageneration },
    )
    return true
  } catch (err) {
    const lostRace = err instanceof PreconditionFailedError || err instanceof ObjectNotFoundError
    if (!lostRace) throw err
    stats.skippedByPrecondition += 1
    logger.info('skipped site: concurrent state transition', { siteId })
    return false
  }
}

/** Phase 1: delete sites whose expires-at has passed. */
async function deleteExpiredSites(
  storage: StoragePort,
  now: Date,
  logger: Logger,
  stats: CleanupStats,
): Promise<void> {
  for (const obj of await storage.list(META_PREFIX)) {
    const siteId = siteIdOfMeta(obj)
    const meta = siteId ? decodeSiteMeta(siteId, obj.metadata ?? {}) : null
    if (!siteId || !meta) continue

    try {
      let state = meta.state
      if (state === 'active' && isExpired(meta, now)) {
        if (!(await claimForDeletion(storage, obj, siteId, logger, stats))) continue
        state = 'deleting'
      }
      if (state === 'deleting') {
        await deletePrefix(storage, siteObjectPrefix(siteId), stats)
        // Delete the meta marker last: a crash before this line leaves the
        // site in state=deleting, and the next run resumes from here.
        await deleteMetaMarker(storage, obj, stats)
        stats.expiredSitesDeleted += 1
        logger.info('deleted expired site', { siteId })
      }
    } catch (err) {
      stats.failures += 1
      logger.error('failed to delete expired site', { siteId, error: String(err) })
    }
  }
}

/** Phase 2: GC uploads stuck in state=uploading for more than UPLOAD_GC_HOURS. */
async function gcStaleUploads(
  storage: StoragePort,
  now: Date,
  logger: Logger,
  stats: CleanupStats,
): Promise<void> {
  const cutoff = now.getTime() - UPLOAD_GC_HOURS * 60 * 60 * 1000
  for (const obj of await storage.list(META_PREFIX)) {
    const siteId = siteIdOfMeta(obj)
    const meta = siteId ? decodeSiteMeta(siteId, obj.metadata ?? {}) : null
    if (!siteId || !meta) continue
    if (meta.state !== 'uploading' || Date.parse(meta.createdAt) >= cutoff) continue

    try {
      // The upload may be finalizing at this very moment.
      if (!(await claimForDeletion(storage, obj, siteId, logger, stats))) continue
      await deletePrefix(storage, `${STAGING_PREFIX}${siteId}/`, stats)
      // Partially extracted files from a failed finalize.
      await deletePrefix(storage, siteObjectPrefix(siteId), stats)
      await deleteMetaMarker(storage, obj, stats)
      stats.staleUploadsDeleted += 1
      logger.info('deleted stale upload', { siteId })
    } catch (err) {
      stats.failures += 1
      logger.error('failed to GC stale upload', { siteId, error: String(err) })
    }
  }
}

/** Phase 3: delete sites/{siteId}/ prefixes that have no meta marker. */
async function gcOrphanPrefixes(
  storage: StoragePort,
  logger: Logger,
  stats: CleanupStats,
): Promise<void> {
  // Order matters: a site's marker is created before its first object, so any
  // prefix seen here already has its marker by the time markers are listed.
  // Listing markers first would delete a site published between the two calls.
  const prefixes = await storage.listPrefixes(SITES_PREFIX, '/')
  const metaIds = new Set<string>()
  for (const obj of await storage.list(META_PREFIX)) {
    metaIds.add(obj.name.slice(META_PREFIX.length))
  }
  for (const prefix of prefixes) {
    // "sites/{siteId}/" → "{siteId}"
    const siteId = prefix.slice(SITES_PREFIX.length).replace(/\/$/, '')
    if (metaIds.has(siteId)) continue
    try {
      await deletePrefix(storage, prefix, stats)
      stats.orphanPrefixesDeleted += 1
      logger.info('deleted orphan prefix', { siteId })
    } catch (err) {
      stats.failures += 1
      logger.error('failed to delete orphan prefix', { siteId, error: String(err) })
    }
  }
}

/**
 * Run all three cleanup phases. Never throws for per-site errors; the caller
 * decides the exit code from stats.failures.
 */
export async function cleanup(
  storage: StoragePort,
  now: Date,
  logger: Logger,
): Promise<CleanupStats> {
  const stats: CleanupStats = {
    expiredSitesDeleted: 0,
    staleUploadsDeleted: 0,
    orphanPrefixesDeleted: 0,
    skippedByPrecondition: 0,
    deletedObjects: 0,
    deletedBytes: 0,
    failures: 0,
  }

  const phases: [string, () => Promise<void>][] = [
    ['expired-sites', () => deleteExpiredSites(storage, now, logger, stats)],
    ['stale-uploads', () => gcStaleUploads(storage, now, logger, stats)],
    ['orphan-prefixes', () => gcOrphanPrefixes(storage, logger, stats)],
  ]
  for (const [phase, run] of phases) {
    try {
      await run()
    } catch (err) {
      // A phase-level failure (e.g. list error) is counted but does not stop
      // the remaining phases.
      stats.failures += 1
      logger.error('cleanup phase failed', { phase, error: String(err) })
    }
  }
  return stats
}
