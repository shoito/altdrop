import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { MAX_ZIP_BYTES } from '@altdrop/shared/limits'
import {
  decodeSiteMeta,
  isSiteId,
  META_PREFIX,
  metaObjectName,
  SCHEMA_VERSION,
  type SiteMeta,
  siteObjectPrefix,
  stagingObjectName,
} from '@altdrop/shared/meta-keys'
import {
  createSiteSchema,
  extendSchema,
  listQuerySchema,
  redeploySchema,
} from '@altdrop/shared/schemas'
import { PreconditionFailedError } from '@altdrop/storage/port'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import pLimit from 'p-limit'
import type { AppContext, AppEnv } from '../context.js'
import { isAdmin } from '../env.js'
import { audit } from '../lib/audit.js'
import { setBounded } from '../lib/bounded-map.js'
import { ApiError } from '../lib/errors.js'
import { computeExtendedExpiry, initialExpiresAt, redeployedExpiry } from '../lib/expiry.js'
import { extractZipToStorage } from '../lib/extract.js'
import { createMeta, type MetaRecord, readMeta, toSummary, updateMeta } from '../lib/meta.js'
import { newSiteId } from '../lib/site-id.js'
import { csrfGuard } from '../middleware/csrf.js'

// Management API (/api/*). Composed with method chaining for Hono RPC typing.

const SITE_ID_RETRY = 5
const DELETE_CONCURRENCY = 16
/** Cap on pending emulate-mode upload sessions (abandoned uploads never delete). */
const MAX_UPLOAD_SESSIONS = 1000

function canModify(ctx: AppContext, meta: SiteMeta, email: string): boolean {
  return meta.owner.toLowerCase() === email.toLowerCase() || isAdmin(ctx.env, email)
}

/** Load meta or 404. Enforces siteId shape first (also a path-traversal guard). */
async function requireMeta(ctx: AppContext, siteId: string): Promise<MetaRecord> {
  if (!isSiteId(siteId)) throw new ApiError(404, 'not_found')
  const record = await readMeta(ctx.storage, siteId)
  if (!record) throw new ApiError(404, 'not_found')
  return record
}

/** Start a resumable session; in emulate mode return the local proxy URL instead. */
async function startUploadSession(
  ctx: AppContext,
  siteId: string,
  zipBytes: number,
): Promise<string> {
  const sessionUri = await ctx.storage.createResumableSession(stagingObjectName(siteId), {
    origin: ctx.env.PUBLIC_ORIGIN,
    contentLength: zipBytes,
    contentType: 'application/zip',
  })
  if (ctx.env.AUTH_MODE === 'emulate') {
    setBounded(ctx.uploadSessions, siteId, sessionUri, MAX_UPLOAD_SESSIONS)
    return `/gcs-upload/${siteId}`
  }
  return sessionUri
}

async function finalizeSite(ctx: AppContext, siteId: string, userEmail: string) {
  const { meta, metageneration } = await requireMeta(ctx, siteId)
  if (!canModify(ctx, meta, userEmail)) throw new ApiError(403, 'forbidden')
  // Its objects are being removed right now; reactivating it would lose them.
  if (meta.state === 'deleting') throw new ApiError(409, 'not_active')

  const stagingName = stagingObjectName(siteId)
  const staging = await ctx.storage.getInfo(stagingName)
  if (!staging) {
    // Idempotency: already processed -> 200, nothing uploaded yet -> 409.
    if (meta.state === 'active') return toSummary(meta, ctx.env.SITES_ORIGIN)
    throw new ApiError(409, 'zip_not_uploaded')
  }
  if (staging.size > MAX_ZIP_BYTES) throw new ApiError(413, 'zip_too_large')

  if (!ctx.extractSemaphore.tryAcquire()) throw new ApiError(503, 'busy', 10)
  // Everything below the acquire lives in the try so the finally always
  // releases — mkdtemp on the memory-backed /tmp can fail with ENOSPC.
  let tmpDir: string | undefined
  try {
    tmpDir = await mkdtemp(join(tmpdir(), 'altdrop-'))
    // Stream the staged zip to /tmp instead of buffering up to 100 MiB (§4.3).
    const staged = await ctx.storage.readStream(stagingName)
    if (!staged) throw new ApiError(409, 'zip_not_uploaded')
    const zipPath = join(tmpDir, `${siteId}.zip`)
    // Cast: the global ReadableStream type and node:stream/web's differ only in
    // their (unused here) async-iteration members.
    const source = Readable.fromWeb(staged.stream as WebReadableStream<Uint8Array>)
    await pipeline(source, createWriteStream(zipPath))

    const isRedeploy = meta.state === 'active'
    const sitePrefix = siteObjectPrefix(siteId)
    const existingBefore = isRedeploy ? await ctx.storage.list(sitePrefix) : []

    // Every validation failure (plan, sizes, checksums) throws BEFORE any
    // object is uploaded, leaving an existing (redeployed) site fully intact.
    const result = await extractZipToStorage({
      zipPath,
      storage: ctx.storage,
      siteId,
    })

    if (isRedeploy) {
      const kept = new Set(result.objectNames)
      const stale = existingBefore.filter((o) => !kept.has(o.name))
      const limit = pLimit(DELETE_CONCURRENCY)
      await Promise.all(
        stale.map((o) => limit(() => ctx.storage.delete(o.name, { ignoreNotFound: true }))),
      )
    }

    const now = ctx.now()
    const updated: SiteMeta = {
      ...meta,
      state: 'active',
      sizeBytes: result.totalBytes,
      fileCount: result.fileCount,
      expiresAt: isRedeploy ? redeployedExpiry(meta.expiresAt, now) : meta.expiresAt,
    }
    await updateMeta(ctx.storage, updated, metageneration)
    await ctx.storage.delete(stagingName, { ignoreNotFound: true })
    ctx.metaCache.invalidate(siteId)
    ctx.uploadSessions.delete(siteId)
    if (isRedeploy) audit('site.redeploy', { siteId, userEmail })
    return toSummary(updated, ctx.env.SITES_ORIGIN)
  } finally {
    ctx.extractSemaphore.release()
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true })
  }
}

export function createSitesRoutes(ctx: AppContext) {
  const sitesOrigin = ctx.env.SITES_ORIGIN
  return new Hono<AppEnv>()
    .use('*', csrfGuard())
    .get('/healthz', (c) => c.json({ ok: true }))
    .get('/me', (c) => {
      const email = c.get('userEmail')
      return c.json({ email, isAdmin: isAdmin(ctx.env, email) })
    })
    .post('/sites', zValidator('json', createSiteSchema), async (c) => {
      const { title, zipBytes } = c.req.valid('json')
      if (zipBytes > MAX_ZIP_BYTES) throw new ApiError(413, 'zip_too_large')
      const now = ctx.now()
      let meta: SiteMeta | null = null
      for (let attempt = 0; attempt < SITE_ID_RETRY && !meta; attempt += 1) {
        const siteId = newSiteId()
        const candidate: SiteMeta = {
          siteId,
          owner: c.get('userEmail'),
          createdAt: now.toISOString(),
          expiresAt: initialExpiresAt(now),
          title: title ?? siteId,
          sizeBytes: 0,
          fileCount: 0,
          state: 'uploading',
          schemaVersion: SCHEMA_VERSION,
        }
        try {
          await createMeta(ctx.storage, candidate)
          meta = candidate
        } catch (err) {
          // siteId collision — regenerate and retry.
          if (!(err instanceof PreconditionFailedError)) throw err
        }
      }
      if (!meta) throw new ApiError(409, 'conflict')
      const uploadUrl = await startUploadSession(ctx, meta.siteId, zipBytes)
      return c.json({ siteId: meta.siteId, uploadUrl }, 201)
    })
    .get('/sites', zValidator('query', listQuerySchema), async (c) => {
      const { scope } = c.req.valid('query')
      const email = c.get('userEmail')
      if (scope === 'all' && !isAdmin(ctx.env, email)) throw new ApiError(403, 'forbidden')
      const markers = await ctx.storage.list(META_PREFIX)
      const sites = markers
        .flatMap((info) => {
          const siteId = info.name.slice(META_PREFIX.length)
          const record = readMetaFromInfo(siteId, info.metadata)
          return record ? [record] : []
        })
        .filter((meta) => {
          if (scope === 'all') return meta.state === 'active'
          if (meta.owner.toLowerCase() !== email.toLowerCase()) return false
          return meta.state === 'active' || meta.state === 'uploading'
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((meta) => toSummary(meta, sitesOrigin))
      return c.json({ sites })
    })
    .post('/sites/:siteId/redeploy', zValidator('json', redeploySchema), async (c) => {
      const siteId = c.req.param('siteId')
      const { zipBytes } = c.req.valid('json')
      const { meta } = await requireMeta(ctx, siteId)
      if (!canModify(ctx, meta, c.get('userEmail'))) throw new ApiError(403, 'forbidden')
      if (meta.state !== 'active') throw new ApiError(409, 'not_active')
      if (zipBytes > MAX_ZIP_BYTES) throw new ApiError(413, 'zip_too_large')
      const uploadUrl = await startUploadSession(ctx, siteId, zipBytes)
      return c.json({ siteId, uploadUrl })
    })
    .post('/sites/:siteId/finalize', async (c) => {
      const site = await finalizeSite(ctx, c.req.param('siteId'), c.get('userEmail'))
      return c.json({ site })
    })
    .patch('/sites/:siteId', zValidator('json', extendSchema), async (c) => {
      const siteId = c.req.param('siteId')
      const { extendDays } = c.req.valid('json')
      const userEmail = c.get('userEmail')
      const { meta, metageneration } = await requireMeta(ctx, siteId)
      if (!canModify(ctx, meta, userEmail)) throw new ApiError(403, 'forbidden')
      if (meta.state !== 'active') throw new ApiError(409, 'not_active')
      const newExpiresAt = computeExtendedExpiry(meta.expiresAt, extendDays, ctx.now())
      const updated: SiteMeta = { ...meta, expiresAt: newExpiresAt }
      await updateMeta(ctx.storage, updated, metageneration)
      ctx.metaCache.invalidate(siteId)
      audit('site.extend', { siteId, userEmail, newExpiresAt })
      return c.json({ site: toSummary(updated, sitesOrigin) })
    })
    .delete('/sites/:siteId', async (c) => {
      const siteId = c.req.param('siteId')
      const userEmail = c.get('userEmail')
      const { meta, metageneration } = await requireMeta(ctx, siteId)
      if (!canModify(ctx, meta, userEmail)) throw new ApiError(403, 'forbidden')
      // Leave `active` first: serving stops at once, a finalize in flight loses
      // its precondition instead of resurrecting the site, and the daily batch
      // finishes the job if this request dies half-way.
      if (meta.state !== 'deleting') {
        await updateMeta(ctx.storage, { ...meta, state: 'deleting' }, metageneration)
        ctx.metaCache.invalidate(siteId)
      }
      await ctx.storage.deletePrefix(siteObjectPrefix(siteId))
      await ctx.storage.delete(stagingObjectName(siteId), { ignoreNotFound: true })
      await ctx.storage.delete(metaObjectName(siteId), { ignoreNotFound: true })
      ctx.metaCache.invalidate(siteId)
      audit('site.delete', { siteId, userEmail })
      return c.body(null, 204)
    })
}

/** Decode list() marker metadata without a per-object re-fetch. */
function readMetaFromInfo(
  siteId: string,
  metadata: Record<string, string> | undefined,
): SiteMeta | null {
  if (!isSiteId(siteId)) return null
  return decodeSiteMeta(siteId, metadata)
}
