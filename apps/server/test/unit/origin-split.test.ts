import { describe, expect, it } from 'vitest'
import {
  asSiteUser,
  asUser,
  makeApp,
  OWNER,
  PUBLIC_ORIGIN,
  SITES_ORIGIN,
  seedSite,
  sid,
} from '../helpers/app.js'

// Host-based origin split (§8): the dashboard origin never serves uploaded
// content, and the serving origin exposes nothing but /s/*.

const dashboardHeaders = asUser(OWNER, false)
const sitesHeaders = asSiteUser()

describe('origin split by Host header', () => {
  it('serves /s/* on the site-serving origin', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('sorigin') }, { 'index.html': 'ok' })
    const res = await app.request(`/s/${meta.siteId}/`, { headers: sitesHeaders })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('ok')
  })

  it('404s /api/* and SPA paths on the site-serving origin', async () => {
    const { app } = makeApp()
    for (const path of ['/api/me', '/api/sites', '/gcs-upload/x', '/', '/all', '/index.html']) {
      const res = await app.request(path, { headers: sitesHeaders })
      expect(res.status, path).toBe(404)
    }
  })

  it('308s /s/* on the dashboard origin to the same path on the serving origin', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('dorigin') }, { 'index.html': 'ok' })
    const res = await app.request(`/s/${meta.siteId}/sub/page.html?a=1`, {
      headers: dashboardHeaders,
    })
    expect(res.status).toBe(308)
    expect(res.headers.get('location')).toBe(`${SITES_ORIGIN}/s/${meta.siteId}/sub/page.html?a=1`)
    // Unknown siteIds are redirected too — the serving origin decides.
    const unknown = await app.request('/s/NOT-A-VALID-ID/', { headers: dashboardHeaders })
    expect(unknown.status).toBe(308)
  })

  it('answers /healthz with 200 on both origins', async () => {
    const { app } = makeApp()
    for (const headers of [dashboardHeaders, sitesHeaders]) {
      const res = await app.request('/healthz', { headers })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ ok: true })
    }
  })

  it('blocks all crawlers via /robots.txt on both origins', async () => {
    const { app } = makeApp()
    for (const headers of [dashboardHeaders, sitesHeaders]) {
      const res = await app.request('/robots.txt', { headers })
      expect(res.status).toBe(200)
      expect(await res.text()).toBe('User-agent: *\nDisallow: /\n')
    }
  })

  it('marks served content noindex', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('robots') }, { 'index.html': 'ok' })
    const res = await app.request(`/s/${meta.siteId}/`, { headers: sitesHeaders })
    expect(res.status).toBe(200)
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    // Misses too, so a 404 page is never indexed either.
    const missing = await app.request(`/s/${meta.siteId}/nope.html`, { headers: sitesHeaders })
    expect(missing.status).toBe(404)
    expect(missing.headers.get('x-robots-tag')).toBe('noindex, nofollow')
  })

  it('never attaches a CSP to served content, but keeps it on the dashboard', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(
      storage,
      { siteId: sid('csp') },
      { 'index.html': 'x', 'app.js': 'console.log(1)' },
    )
    for (const path of [`/s/${meta.siteId}/`, `/s/${meta.siteId}/app.js`]) {
      const res = await app.request(path, { headers: sitesHeaders })
      expect(res.status, path).toBe(200)
      expect(res.headers.get('content-security-policy'), path).toBeNull()
      expect(res.headers.get('x-frame-options'), path).toBeNull()
    }
    const api = await app.request('/api/me', { headers: dashboardHeaders })
    expect(api.headers.get('content-security-policy')).toBe("frame-ancestors 'none'")
    expect(api.headers.get('x-frame-options')).toBe('DENY')
  })

  it('sends root-absolute references back into the site they came from', async () => {
    const { app, storage } = makeApp()
    const meta = await seedSite(storage, { siteId: sid('abs') }, { 'assets/app.js': 'run()' })
    const from = (referer: string, path = '/assets/app.js?v=1', method = 'GET') =>
      app.request(path, { method, headers: { ...sitesHeaders, referer } })

    const res = await from(`${SITES_ORIGIN}/s/${meta.siteId}/sub/page.html`)
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe(`/s/${meta.siteId}/assets/app.js?v=1`)
    // The same URL belongs to a different site for every Referer.
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('vary')).toBe('Referer')

    for (const referer of [
      `${PUBLIC_ORIGIN}/s/${meta.siteId}/`, // not the serving origin
      `https://evil.example/s/${meta.siteId}/`,
      `${SITES_ORIGIN}/s/NOT-A-VALID-ID/`,
      `${SITES_ORIGIN}/`,
    ]) {
      expect((await from(referer)).status, referer).toBe(404)
    }
    expect((await from(`${SITES_ORIGIN}/s/${meta.siteId}/`, '/x', 'POST')).status).toBe(404)
  })

  it('cannot be turned into an open redirect', async () => {
    const { app } = makeApp()
    const referer = `${SITES_ORIGIN}/s/${sid('open')}/`
    const res = await app.request(`${SITES_ORIGIN}//evil.example/x`, {
      headers: { ...sitesHeaders, referer },
    })
    expect(res.headers.get('location')).toBe(`/s/${sid('open')}//evil.example/x`)
  })
})
