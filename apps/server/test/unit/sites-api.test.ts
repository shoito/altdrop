import { MAX_ZIP_BYTES } from '@altdrop/shared/limits'
import { isSiteId, metaObjectName, stagingObjectName } from '@altdrop/shared/meta-keys'
import type { SiteSummary } from '@altdrop/shared/schemas'
import { PreconditionFailedError } from '@altdrop/storage/port'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readMeta } from '../../src/server/lib/meta.js'
import { Semaphore } from '../../src/server/lib/semaphore.js'
import {
  ADMIN,
  asSiteUser,
  asUser,
  DAY,
  jsonHeaders,
  makeApp,
  makeZipBuffer,
  NOW,
  OTHER,
  OWNER,
  SITES_ORIGIN,
  seedSite,
  sid,
} from '../helpers/app.js'

/** Serve requests must arrive on the site-serving origin (§8). */

afterEach(() => {
  vi.restoreAllMocks()
})

const json = (body: unknown) => JSON.stringify(body)

describe('CSRF guard', () => {
  it('rejects mutating requests without the header', async () => {
    const { app } = makeApp()
    const res = await app.request('/api/sites', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ zipBytes: 1 }),
    })
    expect(res.status).toBe(403)
  })

  it('does not apply to GET', async () => {
    const { app } = makeApp()
    const res = await app.request('/api/healthz')
    expect(res.status).toBe(200)
  })
})

describe('GET /api/me', () => {
  it('reports isAdmin from ADMIN_EMAILS', async () => {
    const { app } = makeApp()
    const me = await (await app.request('/api/me', { headers: asUser(ADMIN, false) })).json()
    expect(me).toEqual({ email: ADMIN, isAdmin: true })
    const other = await (await app.request('/api/me', { headers: asUser(OWNER, false) })).json()
    expect(other).toEqual({ email: OWNER, isAdmin: false })
  })
})

describe('POST /api/sites', () => {
  it('creates an uploading site and returns the proxy uploadUrl (emulate)', async () => {
    const { app, storage } = makeApp()
    const res = await app.request('/api/sites', {
      method: 'POST',
      headers: jsonHeaders(OWNER),
      body: json({ title: 'デモ', zipBytes: 1234 }),
    })
    expect(res.status).toBe(201)
    const body = (await res.json()) as { siteId: string; uploadUrl: string }
    expect(isSiteId(body.siteId)).toBe(true)
    expect(body.uploadUrl).toBe(`/gcs-upload/${body.siteId}`)

    const record = await readMeta(storage, body.siteId)
    expect(record?.meta.state).toBe('uploading')
    expect(record?.meta.owner).toBe(OWNER)
    expect(record?.meta.title).toBe('デモ')
    expect(record?.meta.expiresAt).toBe(new Date(NOW.getTime() + 30 * DAY).toISOString())
    // Session was created against the staging object with declared length.
    expect(storage.sessions[0]?.name).toBe(stagingObjectName(body.siteId))
    expect(storage.sessions[0]?.opts.contentLength).toBe(1234)
  })

  it('returns 413 when zipBytes exceeds MAX_ZIP_BYTES', async () => {
    const { app } = makeApp()
    const res = await app.request('/api/sites', {
      method: 'POST',
      headers: jsonHeaders(OWNER),
      body: json({ zipBytes: MAX_ZIP_BYTES + 1 }),
    })
    expect(res.status).toBe(413)
  })

  it('returns 400 for invalid payloads', async () => {
    const { app } = makeApp()
    const res = await app.request('/api/sites', {
      method: 'POST',
      headers: jsonHeaders(OWNER),
      body: json({}),
    })
    expect(res.status).toBe(400)
  })
})

describe('GET /api/sites', () => {
  async function seedThree(storage: Parameters<typeof seedSite>[0]) {
    await seedSite(storage, { siteId: sid('alice1'), owner: OWNER, state: 'active' })
    await seedSite(storage, { siteId: sid('alice2'), owner: OWNER, state: 'uploading' })
    await seedSite(storage, { siteId: sid('bob1'), owner: OTHER, state: 'active' })
  }

  it('scope=mine shows own active sites plus own uploading ones', async () => {
    const { app, storage } = makeApp()
    await seedThree(storage)
    const res = await app.request('/api/sites?scope=mine', { headers: asUser(OWNER, false) })
    expect(res.status).toBe(200)
    const { sites } = (await res.json()) as { sites: SiteSummary[] }
    expect(sites.map((s) => s.siteId).sort()).toEqual([sid('alice1'), sid('alice2')].sort())
    // url is absolute and points at the serving origin (§8).
    for (const site of sites) {
      expect(site.url).toBe(`${SITES_ORIGIN}/s/${site.siteId}/`)
    }
  })

  it('scope=all is admin-only and shows active sites of everyone', async () => {
    const { app, storage } = makeApp()
    await seedThree(storage)
    const forbidden = await app.request('/api/sites?scope=all', { headers: asUser(OWNER, false) })
    expect(forbidden.status).toBe(403)

    const res = await app.request('/api/sites?scope=all', { headers: asUser(ADMIN, false) })
    const { sites } = (await res.json()) as { sites: SiteSummary[] }
    expect(sites.map((s) => s.siteId).sort()).toEqual([sid('alice1'), sid('bob1')].sort())
  })

  it('rejects unknown scopes with 400', async () => {
    const { app } = makeApp()
    const res = await app.request('/api/sites?scope=everyone', { headers: asUser(OWNER, false) })
    expect(res.status).toBe(400)
  })
})

describe('PATCH /api/sites/:siteId (extend)', () => {
  it('extends the expiry for the owner and logs an audit event', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('mine'), owner: OWNER })
    const res = await app.request(`/api/sites/${meta.siteId}`, {
      method: 'PATCH',
      headers: jsonHeaders(OWNER),
      body: json({ extendDays: 30 }),
    })
    expect(res.status).toBe(200)
    const { site } = (await res.json()) as { site: SiteSummary }
    expect(site.expiresAt).toBe(new Date(NOW.getTime() + 60 * DAY).toISOString())

    const audit = logSpy.mock.calls
      .map((c) => JSON.parse(String(c[0])))
      .find((e) => e.event === 'site.extend')
    expect(audit).toMatchObject({ severity: 'NOTICE', siteId: meta.siteId, userEmail: OWNER })
  })

  it('caps the expiry at now + 90 days', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, {
      siteId: sid('longa'),
      owner: OWNER,
      expiresAt: new Date(NOW.getTime() + 80 * DAY).toISOString(),
    })
    const res = await app.request(`/api/sites/${meta.siteId}`, {
      method: 'PATCH',
      headers: jsonHeaders(OWNER),
      body: json({ extendDays: 90 }),
    })
    const { site } = (await res.json()) as { site: SiteSummary }
    expect(site.expiresAt).toBe(new Date(NOW.getTime() + 90 * DAY).toISOString())
  })

  it('admin may extend anyone; strangers get 403', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('bobsite'), owner: OTHER })
    const forbidden = await app.request(`/api/sites/${meta.siteId}`, {
      method: 'PATCH',
      headers: jsonHeaders(OWNER),
      body: json({ extendDays: 1 }),
    })
    expect(forbidden.status).toBe(403)

    const ok = await app.request(`/api/sites/${meta.siteId}`, {
      method: 'PATCH',
      headers: jsonHeaders(ADMIN),
      body: json({ extendDays: 1 }),
    })
    expect(ok.status).toBe(200)
  })

  it('returns 404 for unknown or malformed siteIds', async () => {
    const { app } = makeApp()
    for (const target of [sid('nope'), '../../etc/passwd', 'UPPERCASE0123456789A']) {
      const res = await app.request(`/api/sites/${encodeURIComponent(target)}`, {
        method: 'PATCH',
        headers: jsonHeaders(OWNER),
        body: json({ extendDays: 1 }),
      })
      expect(res.status).toBe(404)
    }
  })

  it('maps optimistic-lock conflicts (412) to 409', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('race'), owner: OWNER })
    vi.spyOn(storage, 'setMetadata').mockRejectedValueOnce(new PreconditionFailedError())
    const res = await app.request(`/api/sites/${meta.siteId}`, {
      method: 'PATCH',
      headers: jsonHeaders(OWNER),
      body: json({ extendDays: 1 }),
    })
    expect(res.status).toBe(409)
  })
})

describe('DELETE /api/sites/:siteId', () => {
  it('deletes objects + meta and serves 404 immediately (cache invalidated)', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { app, storage } = makeApp()
    const meta = await seedSite(
      storage,
      { siteId: sid('gone'), owner: OWNER },
      { 'index.html': '<p>hi</p>' },
    )
    // Warm the serve cache first.
    const before = await app.request(`/s/${meta.siteId}/`, { headers: asSiteUser(OWNER) })
    expect(before.status).toBe(200)

    const res = await app.request(`/api/sites/${meta.siteId}`, {
      method: 'DELETE',
      headers: asUser(OWNER),
    })
    expect(res.status).toBe(204)
    expect(await storage.getInfo(metaObjectName(meta.siteId))).toBeNull()
    expect(await storage.list(`sites/${meta.siteId}/`)).toEqual([])

    const after = await app.request(`/s/${meta.siteId}/`, { headers: asSiteUser(OWNER) })
    expect(after.status).toBe(404)

    const audit = logSpy.mock.calls
      .map((c) => JSON.parse(String(c[0])))
      .find((e) => e.event === 'site.delete')
    expect(audit).toMatchObject({ siteId: meta.siteId, userEmail: OWNER, action: 'delete' })
  })

  it('owner-or-admin only', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('prot'), owner: OTHER })
    const forbidden = await app.request(`/api/sites/${meta.siteId}`, {
      method: 'DELETE',
      headers: asUser(OWNER),
    })
    expect(forbidden.status).toBe(403)
    const ok = await app.request(`/api/sites/${meta.siteId}`, {
      method: 'DELETE',
      headers: asUser(ADMIN),
    })
    expect(ok.status).toBe(204)
  })
})

describe('POST /api/sites/:siteId/finalize (new upload)', () => {
  async function createSite(app: ReturnType<typeof makeApp>['app']) {
    const res = await app.request('/api/sites', {
      method: 'POST',
      headers: jsonHeaders(OWNER),
      body: json({ zipBytes: 100 }),
    })
    return (await res.json()) as { siteId: string }
  }

  it('extracts the staged zip and activates the site', async () => {
    const { app, storage } = makeApp()
    const { siteId } = await createSite(app)
    await storage.save(
      stagingObjectName(siteId),
      makeZipBuffer({ 'dist/index.html': '<h1>ok</h1>', 'dist/app.js': 'x' }),
    )
    const res = await app.request(`/api/sites/${siteId}/finalize`, {
      method: 'POST',
      headers: asUser(OWNER),
    })
    expect(res.status).toBe(200)
    const { site } = (await res.json()) as { site: SiteSummary }
    expect(site.state).toBe('active')
    expect(site.url).toBe(`${SITES_ORIGIN}/s/${siteId}/`)
    expect(site.fileCount).toBe(2)
    expect(site.sizeBytes).toBeGreaterThan(0)
    // Single top dir stripped; staging removed.
    expect(await storage.read(`sites/${siteId}/index.html`)).not.toBeNull()
    expect(await storage.getInfo(stagingObjectName(siteId))).toBeNull()
  })

  it('is idempotent: 200 when already active, 409 when nothing was uploaded', async () => {
    const { app, storage } = makeApp()
    const { siteId } = await createSite(app)
    const notUploaded = await app.request(`/api/sites/${siteId}/finalize`, {
      method: 'POST',
      headers: asUser(OWNER),
    })
    expect(notUploaded.status).toBe(409)

    await storage.save(stagingObjectName(siteId), makeZipBuffer({ 'index.html': 'x' }))
    await app.request(`/api/sites/${siteId}/finalize`, { method: 'POST', headers: asUser(OWNER) })
    const again = await app.request(`/api/sites/${siteId}/finalize`, {
      method: 'POST',
      headers: asUser(OWNER),
    })
    expect(again.status).toBe(200)
  })

  it('rejects zips without index.html: 400, site stays uploading, nothing uploaded', async () => {
    const { app, storage } = makeApp()
    const { siteId } = await createSite(app)
    await storage.save(stagingObjectName(siteId), makeZipBuffer({ 'style.css': 'x' }))
    const res = await app.request(`/api/sites/${siteId}/finalize`, {
      method: 'POST',
      headers: asUser(OWNER),
    })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toBe('missing_index_html')
    expect((await readMeta(storage, siteId))?.meta.state).toBe('uploading')
    expect(await storage.list(`sites/${siteId}/`)).toEqual([])
  })

  it('rejects an oversized staged zip with 413', async () => {
    const { app, storage } = makeApp()
    const { siteId } = await createSite(app)
    await storage.save(stagingObjectName(siteId), new Uint8Array(MAX_ZIP_BYTES + 1))
    const res = await app.request(`/api/sites/${siteId}/finalize`, {
      method: 'POST',
      headers: asUser(OWNER),
    })
    expect(res.status).toBe(413)
  })

  it('returns 503 with Retry-After when the extraction semaphore is exhausted', async () => {
    const { app, storage } = makeApp({ extractSemaphore: new Semaphore(0) })
    const { siteId } = await createSite(app)
    await storage.save(stagingObjectName(siteId), makeZipBuffer({ 'index.html': 'x' }))
    const res = await app.request(`/api/sites/${siteId}/finalize`, {
      method: 'POST',
      headers: asUser(OWNER),
    })
    expect(res.status).toBe(503)
    expect(res.headers.get('retry-after')).toBe('10')
  })

  it('strangers cannot finalize', async () => {
    const { app, storage } = makeApp()
    const { siteId } = await createSite(app)
    await storage.save(stagingObjectName(siteId), makeZipBuffer({ 'index.html': 'x' }))
    const res = await app.request(`/api/sites/${siteId}/finalize`, {
      method: 'POST',
      headers: asUser(OTHER),
    })
    expect(res.status).toBe(403)
  })
})

describe('redeploy flow', () => {
  it('POST /redeploy requires active state and ownership', async () => {
    const { app, storage } = makeApp()
    const active = await seedSite(storage, { siteId: sid('act'), owner: OWNER })
    const uploading = await seedSite(storage, {
      siteId: sid('upl'),
      owner: OWNER,
      state: 'uploading',
    })

    const ok = await app.request(`/api/sites/${active.siteId}/redeploy`, {
      method: 'POST',
      headers: jsonHeaders(OWNER),
      body: json({ zipBytes: 10 }),
    })
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as { uploadUrl: string }).uploadUrl).toBe(
      `/gcs-upload/${active.siteId}`,
    )

    const wrongState = await app.request(`/api/sites/${uploading.siteId}/redeploy`, {
      method: 'POST',
      headers: jsonHeaders(OWNER),
      body: json({ zipBytes: 10 }),
    })
    expect(wrongState.status).toBe(409)

    const forbidden = await app.request(`/api/sites/${active.siteId}/redeploy`, {
      method: 'POST',
      headers: jsonHeaders(OTHER),
      body: json({ zipBytes: 10 }),
    })
    expect(forbidden.status).toBe(403)

    const tooBig = await app.request(`/api/sites/${active.siteId}/redeploy`, {
      method: 'POST',
      headers: jsonHeaders(OWNER),
      body: json({ zipBytes: MAX_ZIP_BYTES + 1 }),
    })
    expect(tooBig.status).toBe(413)
  })

  it('finalize on an active site replaces content, deletes stale files, renews expiry', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { app, storage } = makeApp()
    const meta = await seedSite(
      storage,
      {
        siteId: sid('redep'),
        owner: OWNER,
        expiresAt: new Date(NOW.getTime() + 3 * DAY).toISOString(),
      },
      { 'index.html': 'old', 'old.css': 'stale' },
    )
    await storage.save(
      stagingObjectName(meta.siteId),
      makeZipBuffer({ 'index.html': 'new', 'new.js': 'x' }),
    )
    const res = await app.request(`/api/sites/${meta.siteId}/finalize`, {
      method: 'POST',
      headers: asUser(OWNER),
    })
    expect(res.status).toBe(200)
    const { site } = (await res.json()) as { site: SiteSummary }
    // 3 days left -> renewed to now + 30d.
    expect(site.expiresAt).toBe(new Date(NOW.getTime() + 30 * DAY).toISOString())
    // Stale diff: old.css removed, new files present, content replaced.
    expect(await storage.read(`sites/${meta.siteId}/old.css`)).toBeNull()
    expect(await storage.read(`sites/${meta.siteId}/new.js`)).not.toBeNull()
    const index = await storage.read(`sites/${meta.siteId}/index.html`)
    expect(new TextDecoder().decode(index ?? new Uint8Array())).toBe('new')

    const audit = logSpy.mock.calls
      .map((c) => JSON.parse(String(c[0])))
      .find((e) => e.event === 'site.redeploy')
    expect(audit).toMatchObject({ siteId: meta.siteId, action: 'redeploy' })
  })

  it('never shortens an expiry the owner already extended', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { app, storage } = makeApp()
    const expiresAt = new Date(NOW.getTime() + 75 * DAY).toISOString()
    const meta = await seedSite(storage, { siteId: sid('extended'), expiresAt })
    await storage.save(stagingObjectName(meta.siteId), makeZipBuffer({ 'index.html': 'new' }))
    const res = await app.request(`/api/sites/${meta.siteId}/finalize`, {
      method: 'POST',
      headers: asUser(OWNER),
    })
    const { site } = (await res.json()) as { site: SiteSummary }
    expect(site.expiresAt).toBe(expiresAt)
  })

  it('a failed redeploy leaves the existing site fully intact', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(
      storage,
      { siteId: sid('safe'), owner: OWNER },
      { 'index.html': 'old', 'keep.css': 'keep' },
    )
    await storage.save(stagingObjectName(meta.siteId), makeZipBuffer({ 'no-index.txt': 'x' }))
    const res = await app.request(`/api/sites/${meta.siteId}/finalize`, {
      method: 'POST',
      headers: asUser(OWNER),
    })
    expect(res.status).toBe(400)

    const record = await readMeta(storage, meta.siteId)
    expect(record?.meta.state).toBe('active')
    expect(record?.meta.expiresAt).toBe(meta.expiresAt)
    const index = await storage.read(`sites/${meta.siteId}/index.html`)
    expect(new TextDecoder().decode(index ?? new Uint8Array())).toBe('old')
    expect(await storage.read(`sites/${meta.siteId}/keep.css`)).not.toBeNull()
    // Serving still works.
    const serve = await app.request(`/s/${meta.siteId}/`, { headers: asSiteUser(OWNER) })
    expect(serve.status).toBe(200)
  })
})

describe('/gcs-upload proxy registration', () => {
  it('404s for unknown upload sessions', async () => {
    const { app } = makeApp()
    const res = await app.request(`/gcs-upload/${sid('nosession')}`, {
      method: 'PUT',
      headers: asUser(OWNER),
      body: 'x',
    })
    expect(res.status).toBe(404)
  })
})

describe('sites being deleted', () => {
  it('cannot be extended or finalized back to life', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('dying'), state: 'deleting' })
    await storage.save(stagingObjectName(meta.siteId), makeZipBuffer({ 'index.html': 'x' }))
    const extended = await app.request(`/api/sites/${meta.siteId}`, {
      method: 'PATCH',
      headers: jsonHeaders(OWNER),
      body: json({ extendDays: 1 }),
    })
    expect(extended.status).toBe(409)
    const finalized = await app.request(`/api/sites/${meta.siteId}/finalize`, {
      method: 'POST',
      headers: asUser(OWNER),
    })
    expect(finalized.status).toBe(409)
    expect((await readMeta(storage, meta.siteId))?.meta.state).toBe('deleting')
  })

  it('stop being served even when the deletion fails half-way, and can be retried', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('half') }, { 'index.html': 'x' })
    const target = `sites/${meta.siteId}/index.html`
    const del = () =>
      app.request(`/api/sites/${meta.siteId}`, { method: 'DELETE', headers: asUser(OWNER) })

    storage.failDeletes.add(target)
    expect((await del()).status).toBe(500)
    const served = await app.request(`/s/${meta.siteId}/`, { headers: asSiteUser(OWNER) })
    expect(served.status).toBe(404)

    storage.failDeletes.delete(target)
    expect((await del()).status).toBe(204)
    expect(storage.names()).toEqual([])
  })

  it('an unfinished upload can be deleted by its owner', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('stuck'), state: 'uploading' })
    const res = await app.request(`/api/sites/${meta.siteId}`, {
      method: 'DELETE',
      headers: asUser(OWNER),
    })
    expect(res.status).toBe(204)
    expect(storage.names()).toEqual([])
  })
})
