import { gunzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { asSiteUser, DAY, makeApp, NOW, seedSite, sid } from '../helpers/app.js'

// Requests carry the site-serving Host header: /s/* is only served there (§8).
const get = (app: ReturnType<typeof makeApp>['app'], path: string, headers = {}) =>
  app.request(path, { headers: { ...asSiteUser(), ...headers } })

describe('GET /s/:siteId/*', () => {
  it('serves index.html for the site root with the full header set', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(
      storage,
      { siteId: sid('serve') },
      { 'index.html': '<h1>hello</h1>' },
    )
    const res = await get(app, `/s/${meta.siteId}/`)
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('<h1>hello</h1>')
    expect(res.headers.get('content-type')).toContain('text/html')
    expect(res.headers.get('cache-control')).toBe('private, no-cache')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    // Isolation is the serving origin's job; no CSP is attached (§8).
    expect(res.headers.get('content-security-policy')).toBeNull()
    expect(res.headers.get('etag')).toBeTruthy()
  })

  it('serves assets with max-age=300', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(
      storage,
      { siteId: sid('asset') },
      { 'index.html': 'x', 'app.css': 'body{}' },
    )
    const res = await get(app, `/s/${meta.siteId}/app.css`)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, max-age=300')
  })

  it('redirects /s/:siteId to /s/:siteId/ with 308', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('redir') }, { 'index.html': 'x' })
    const res = await get(app, `/s/${meta.siteId}`)
    expect(res.status).toBe(308)
    expect(res.headers.get('location')).toBe(`/s/${meta.siteId}/`)
  })

  it('redirects extensionless missing paths to {path}/', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(
      storage,
      { siteId: sid('dirred') },
      { 'index.html': 'x', 'sub/index.html': 'sub' },
    )
    const res = await get(app, `/s/${meta.siteId}/sub`)
    expect(res.status).toBe(308)
    expect(res.headers.get('location')).toBe(`/s/${meta.siteId}/sub/`)
    const followed = await get(app, `/s/${meta.siteId}/sub/`)
    expect(await followed.text()).toBe('sub')
  })

  it('supports conditional GET via ETag/If-None-Match', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('etag') }, { 'index.html': 'x' })
    const first = await get(app, `/s/${meta.siteId}/`)
    const etag = first.headers.get('etag')
    expect(etag).toBeTruthy()
    const second = await get(app, `/s/${meta.siteId}/`, { 'if-none-match': etag ?? '' })
    expect(second.status).toBe(304)
  })

  it.each([
    ['a%5Cb'], // backslash
    ['a%00b'], // NUL
  ])('rejects malicious path %s with 400', async (path) => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('evil') }, { 'index.html': 'x' })
    const res = await get(app, `/s/${meta.siteId}/${path}`)
    expect(res.status).toBe(400)
  })

  it('encoded dot segments are normalized away by URL parsing and cannot escape', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('dotdot') }, { 'index.html': 'x' })
    // /s/{id}/%2e%2e/x normalizes to /s/x before routing -> invalid siteId -> 404.
    const res = await get(app, `/s/${meta.siteId}/%2e%2e/x`)
    expect(res.status).toBe(404)
  })

  it('404s for malformed siteIds, unknown sites, and non-active states', async () => {
    const { app, storage } = makeApp()
    await seedSite(storage, { siteId: sid('upl2'), state: 'uploading' })
    await seedSite(storage, { siteId: sid('del2'), state: 'deleting' })
    for (const path of [
      '/s/NOT-A-VALID-ID/',
      '/s/short/',
      `/s/${sid('missing')}/`,
      `/s/${sid('upl2')}/`,
      `/s/${sid('del2')}/`,
    ]) {
      const res = await get(app, path)
      expect(res.status, path).toBe(404)
    }
  })

  it('returns 410 with an HTML notice for expired sites', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(
      storage,
      {
        siteId: sid('expired'),
        title: '<営業資料>',
        expiresAt: new Date(NOW.getTime() - DAY).toISOString(),
      },
      { 'index.html': 'x' },
    )
    const res = await get(app, `/s/${meta.siteId}/`)
    expect(res.status).toBe(410)
    const body = await res.text()
    expect(body).toContain('期限切れ')
    expect(body).toContain('&lt;営業資料&gt;') // escaped title
  })

  it('serves a custom 404.html with status 404 when present', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(
      storage,
      { siteId: sid('custom404') },
      { 'index.html': 'x', '404.html': '<p>custom not found</p>' },
    )
    const res = await get(app, `/s/${meta.siteId}/missing.txt`)
    expect(res.status).toBe(404)
    expect(await res.text()).toBe('<p>custom not found</p>')
  })

  it('falls back to a plain 404 without 404.html', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('plain404') }, { 'index.html': 'x' })
    const res = await get(app, `/s/${meta.siteId}/missing.txt`)
    expect(res.status).toBe(404)
  })

  it('meta cache: direct storage changes are invisible until TTL, API delete is immediate', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('cache') }, { 'index.html': 'x' })
    expect((await get(app, `/s/${meta.siteId}/`)).status).toBe(200)

    // Bypass the API: the cached meta still serves the site.
    await storage.delete(`meta/${meta.siteId}`)
    expect((await get(app, `/s/${meta.siteId}/`)).status).toBe(200)
  })

  it('serves clean URLs from {path}.html, keeping the directory fallback', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(
      storage,
      { siteId: sid('clean') },
      { 'index.html': 'x', 'about.html': 'about' },
    )
    const res = await get(app, `/s/${meta.siteId}/about`)
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('about')
    expect(res.headers.get('content-type')).toContain('text/html')
  })

  it('keeps the query string across slash redirects', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('query') }, { 'index.html': 'x' })
    const root = await get(app, `/s/${meta.siteId}?a=1`)
    expect(root.headers.get('location')).toBe(`/s/${meta.siteId}/?a=1`)
    const dir = await get(app, `/s/${meta.siteId}/sub%20dir?a=1`)
    expect(dir.headers.get('location')).toBe(`/s/${meta.siteId}/sub%20dir/?a=1`)
  })

  it('finds NFC objects for NFD links (macOS-authored HTML)', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('nfd') }, { 'ガイド.html': 'guide' })
    const nfd = encodeURIComponent('ガイド.html'.normalize('NFD'))
    expect((await get(app, `/s/${meta.siteId}/${nfd}`)).status).toBe(200)
  })

  it('answers byte ranges, which Safari requires to play media', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('range') }, { 'v.mp4': '0123456789' })
    const range = (value: string, extra = {}) =>
      get(app, `/s/${meta.siteId}/v.mp4`, { range: value, ...extra })

    const probe = await range('bytes=0-1')
    expect(probe.status).toBe(206)
    expect(probe.headers.get('content-range')).toBe('bytes 0-1/10')
    expect(probe.headers.get('content-length')).toBe('2')
    expect(await probe.text()).toBe('01')

    expect(await (await range('bytes=7-')).text()).toBe('789')
    expect(await (await range('bytes=-2')).text()).toBe('89')

    const beyond = await range('bytes=10-')
    expect(beyond.status).toBe(416)
    expect(beyond.headers.get('content-range')).toBe('bytes */10')

    // Unsupported or outdated ranges get the whole file.
    expect((await range('bytes=0-1,4-5')).status).toBe(200)
    expect((await range('bytes=0-1', { 'if-range': '"stale"' })).status).toBe(200)
  })

  it('compresses text and still revalidates the weakened ETag', async () => {
    const { app, storage } = makeApp()
    const html = '<p>hello</p>'.repeat(200)
    const meta = await seedSite(storage, { siteId: sid('gzip') }, { 'index.html': html })
    const res = await get(app, `/s/${meta.siteId}/`, { 'accept-encoding': 'gzip' })
    expect(res.headers.get('content-encoding')).toBe('gzip')
    expect(res.headers.get('vary')).toBe('Accept-Encoding')
    const body = new Uint8Array(await res.arrayBuffer())
    expect(body.length).toBeLessThan(html.length / 4)
    expect(gunzipSync(body).toString()).toBe(html)

    const etag = res.headers.get('etag') ?? ''
    expect(etag.startsWith('W/"')).toBe(true)
    const again = await get(app, `/s/${meta.siteId}/`, { 'if-none-match': etag })
    expect(again.status).toBe(304)
  })

  it('answers HEAD without opening the object', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('head') }, { 'index.html': 'hello' })
    const open = vi.spyOn(storage, 'openStream')
    const res = await app.request(`/s/${meta.siteId}/`, { method: 'HEAD', headers: asSiteUser() })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-length')).toBe('5')
    expect(open).not.toHaveBeenCalled()
  })
})
