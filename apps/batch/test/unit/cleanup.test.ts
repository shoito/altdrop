import {
  encodeSiteMeta,
  metaObjectName,
  SCHEMA_VERSION,
  type SiteState,
  siteObjectPrefix,
  stagingObjectName,
} from '@altdrop/shared/meta-keys'
import { MemoryStorage } from '@altdrop/storage/memory'
import { describe, expect, it } from 'vitest'
import { cleanup, type Logger } from '../../src/cleanup.js'

const NOW = new Date('2026-08-01T04:00:00Z')
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

const noopLogger: Logger = { info: () => {}, error: () => {} }

// Valid siteIds are exactly 20 chars of [a-z0-9].
const sid = (c: string) => c.repeat(20)

function seedSite(
  storage: MemoryStorage,
  siteId: string,
  opts: {
    state: SiteState
    createdAt?: Date
    expiresAt?: Date
    files?: Record<string, number>
    stagingBytes?: number
  },
): void {
  storage.put(metaObjectName(siteId), {
    metadata: encodeSiteMeta({
      siteId,
      owner: 'taro@example.com',
      createdAt: (opts.createdAt ?? new Date(NOW.getTime() - DAY_MS)).toISOString(),
      expiresAt: (opts.expiresAt ?? new Date(NOW.getTime() + 30 * DAY_MS)).toISOString(),
      title: 'test site',
      sizeBytes: 0,
      fileCount: 0,
      state: opts.state,
      schemaVersion: SCHEMA_VERSION,
    }),
  })
  for (const [path, size] of Object.entries(opts.files ?? {})) {
    storage.put(`${siteObjectPrefix(siteId)}${path}`, { size })
  }
  if (opts.stagingBytes !== undefined) {
    storage.put(stagingObjectName(siteId), { size: opts.stagingBytes })
  }
}

describe('phase 1: expired site deletion', () => {
  it('deletes an expired active site via deleting state and keeps unexpired ones', async () => {
    const storage = new MemoryStorage()
    const expired = sid('a')
    const alive = sid('b')
    seedSite(storage, expired, {
      state: 'active',
      expiresAt: new Date(NOW.getTime() - HOUR_MS),
      files: { 'index.html': 100, 'assets/app.css': 200 },
    })
    seedSite(storage, alive, {
      state: 'active',
      expiresAt: new Date(NOW.getTime() + HOUR_MS),
      files: { 'index.html': 100 },
    })

    const stats = await cleanup(storage, NOW, noopLogger)

    expect(stats.expiredSitesDeleted).toBe(1)
    expect(stats.failures).toBe(0)
    expect(storage.names(siteObjectPrefix(expired))).toEqual([])
    expect(storage.has(metaObjectName(expired))).toBe(false)
    expect(storage.has(metaObjectName(alive))).toBe(true)
    expect(storage.names(siteObjectPrefix(alive))).toHaveLength(1)
  })

  it('deletes the meta marker only after all site objects', async () => {
    const storage = new MemoryStorage()
    const siteId = sid('a')
    seedSite(storage, siteId, {
      state: 'active',
      expiresAt: new Date(NOW.getTime() - HOUR_MS),
      files: { 'index.html': 1, 'a.js': 1, 'b.js': 1 },
    })

    await cleanup(storage, NOW, noopLogger)

    const metaDeleteIndex = storage.ops.indexOf(`delete:${metaObjectName(siteId)}`)
    const siteDeleteIndexes = storage.ops
      .map((op, i) => (op.startsWith(`delete:${siteObjectPrefix(siteId)}`) ? i : -1))
      .filter((i) => i >= 0)
    expect(metaDeleteIndex).toBeGreaterThanOrEqual(0)
    expect(siteDeleteIndexes).toHaveLength(3)
    for (const i of siteDeleteIndexes) expect(i).toBeLessThan(metaDeleteIndex)
  })

  it('skips a site on metageneration conflict (412) and continues with others', async () => {
    const storage = new MemoryStorage()
    const contested = sid('a')
    const expired = sid('b')
    seedSite(storage, contested, {
      state: 'active',
      expiresAt: new Date(NOW.getTime() - HOUR_MS),
      files: { 'index.html': 10 },
    })
    seedSite(storage, expired, {
      state: 'active',
      expiresAt: new Date(NOW.getTime() - HOUR_MS),
      files: { 'index.html': 10 },
    })
    storage.preconditionFailOnce.add(metaObjectName(contested))

    const stats = await cleanup(storage, NOW, noopLogger)

    expect(stats.skippedByPrecondition).toBe(1)
    expect(stats.failures).toBe(0)
    expect(stats.expiredSitesDeleted).toBe(1)
    // The contested site is left untouched for the other process.
    expect(storage.has(metaObjectName(contested))).toBe(true)
    expect(storage.names(siteObjectPrefix(contested))).toHaveLength(1)
    expect(storage.has(metaObjectName(expired))).toBe(false)
  })

  it('completes a run that crashed after sites deletion but before meta deletion', async () => {
    const storage = new MemoryStorage()
    const siteId = sid('a')
    // state=deleting with no site objects left = crash right before meta delete.
    seedSite(storage, siteId, {
      state: 'deleting',
      expiresAt: new Date(NOW.getTime() - HOUR_MS),
    })

    const stats = await cleanup(storage, NOW, noopLogger)

    expect(stats.expiredSitesDeleted).toBe(1)
    expect(stats.failures).toBe(0)
    expect(storage.has(metaObjectName(siteId))).toBe(false)
  })
})

describe('phase 2: stale upload GC', () => {
  it('GCs uploads older than 24h and keeps younger ones', async () => {
    const storage = new MemoryStorage()
    const stale = sid('a')
    const recent = sid('b')
    seedSite(storage, stale, {
      state: 'uploading',
      createdAt: new Date(NOW.getTime() - 25 * HOUR_MS),
      files: { 'partial.html': 30 },
      stagingBytes: 50,
    })
    seedSite(storage, recent, {
      state: 'uploading',
      createdAt: new Date(NOW.getTime() - 23 * HOUR_MS),
      stagingBytes: 50,
    })

    const stats = await cleanup(storage, NOW, noopLogger)

    expect(stats.staleUploadsDeleted).toBe(1)
    expect(stats.failures).toBe(0)
    expect(storage.has(metaObjectName(stale))).toBe(false)
    expect(storage.has(stagingObjectName(stale))).toBe(false)
    expect(storage.names(siteObjectPrefix(stale))).toEqual([])
    expect(storage.has(metaObjectName(recent))).toBe(true)
    expect(storage.has(stagingObjectName(recent))).toBe(true)
  })
})

describe('phase 3: orphan prefix GC', () => {
  it('deletes sites/ prefixes without meta and keeps ones with meta', async () => {
    const storage = new MemoryStorage()
    const orphan = sid('a')
    const kept = sid('b')
    storage.put(`${siteObjectPrefix(orphan)}index.html`, { size: 70 })
    seedSite(storage, kept, { state: 'active', files: { 'index.html': 10 } })

    const stats = await cleanup(storage, NOW, noopLogger)

    expect(stats.orphanPrefixesDeleted).toBe(1)
    expect(stats.failures).toBe(0)
    expect(storage.names(siteObjectPrefix(orphan))).toEqual([])
    expect(storage.names(siteObjectPrefix(kept))).toHaveLength(1)
    expect(storage.has(metaObjectName(kept))).toBe(true)
  })
})

describe('races with the server', () => {
  it('keeps a site published while the orphan scan is running', async () => {
    const storage = new MemoryStorage()
    const fresh = sid('n')
    // The third listing of meta/ belongs to the orphan phase; publish the site
    // on whichever listing that phase performs first.
    let metaLists = 0
    const publish = () => {
      if (!storage.has(metaObjectName(fresh))) {
        seedSite(storage, fresh, { state: 'active', files: { 'index.html': 10 } })
      }
    }
    const list = storage.list.bind(storage)
    storage.list = async (prefix) => {
      const result = await list(prefix)
      if (prefix === 'meta/' && ++metaLists === 3) publish()
      return result
    }
    const listPrefixes = storage.listPrefixes.bind(storage)
    storage.listPrefixes = async (prefix, delimiter) => {
      const result = await listPrefixes(prefix, delimiter)
      publish()
      return result
    }

    const stats = await cleanup(storage, NOW, noopLogger)

    expect(stats.orphanPrefixesDeleted).toBe(0)
    expect(storage.names(siteObjectPrefix(fresh))).toHaveLength(1)
  })

  it('leaves a stale upload alone when it is finalized concurrently', async () => {
    const storage = new MemoryStorage()
    const siteId = sid('a')
    seedSite(storage, siteId, {
      state: 'uploading',
      createdAt: new Date(NOW.getTime() - 25 * HOUR_MS),
      files: { 'index.html': 10 },
    })
    storage.preconditionFailOnce.add(metaObjectName(siteId))

    const stats = await cleanup(storage, NOW, noopLogger)

    expect(stats.skippedByPrecondition).toBe(1)
    expect(stats.failures).toBe(0)
    expect(storage.names(siteObjectPrefix(siteId))).toHaveLength(1)
  })
})

describe('failure handling and aggregation', () => {
  it('records a failure (non-zero exit) but continues with other sites', async () => {
    const storage = new MemoryStorage()
    const failing = sid('a')
    const expired = sid('b')
    seedSite(storage, failing, {
      state: 'active',
      expiresAt: new Date(NOW.getTime() - HOUR_MS),
      files: { 'index.html': 10 },
    })
    seedSite(storage, expired, {
      state: 'active',
      expiresAt: new Date(NOW.getTime() - HOUR_MS),
      files: { 'index.html': 10 },
    })
    storage.failDeletes.add(`${siteObjectPrefix(failing)}index.html`)

    const stats = await cleanup(storage, NOW, noopLogger)

    // main() maps stats.failures > 0 to exit code 1.
    expect(stats.failures).toBeGreaterThan(0)
    // Meta of the failing site is kept (meta is deleted last), so the next
    // run resumes from state=deleting.
    expect(storage.has(metaObjectName(failing))).toBe(true)
    // The other expired site was still processed to completion.
    expect(storage.has(metaObjectName(expired))).toBe(false)
    expect(storage.names(siteObjectPrefix(expired))).toEqual([])
    expect(stats.expiredSitesDeleted).toBe(1)
  })

  it('aggregates deleted object counts and bytes across all phases', async () => {
    const storage = new MemoryStorage()
    seedSite(storage, sid('a'), {
      state: 'active',
      expiresAt: new Date(NOW.getTime() - HOUR_MS),
      files: { 'index.html': 100, 'app.js': 200 },
    })
    seedSite(storage, sid('b'), {
      state: 'uploading',
      createdAt: new Date(NOW.getTime() - 25 * HOUR_MS),
      files: { 'partial.html': 30 },
      stagingBytes: 50,
    })
    storage.put(`${siteObjectPrefix(sid('c'))}index.html`, { size: 70 })

    const stats = await cleanup(storage, NOW, noopLogger)

    expect(stats).toEqual({
      expiredSitesDeleted: 1,
      staleUploadsDeleted: 1,
      orphanPrefixesDeleted: 1,
      skippedByPrecondition: 0,
      // 2 site files + meta, staging zip + partial file + meta, orphan file.
      deletedObjects: 7,
      deletedBytes: 100 + 200 + 50 + 30 + 70,
      failures: 0,
    })
    expect(storage.objects.size).toBe(0)
  })
})
