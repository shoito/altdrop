import { describe, expect, it } from 'vitest'
import {
  asUser,
  makeApp,
  OWNER,
  SITES_ORIGIN,
  seedSite,
  sid,
  sitesHostHeader,
} from '../helpers/app.js'

// Host-based origin split (§8): the dashboard origin never serves uploaded
// content, and the serving origin exposes nothing but /s/*.

const dashboardHeaders = { ...asUser(OWNER, false) }
const sitesHeaders = { ...asUser(OWNER, false), ...sitesHostHeader() }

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
})
