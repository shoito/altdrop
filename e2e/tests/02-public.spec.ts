import { expect, test } from '@playwright/test'
import { deploySite } from '../helpers/api.js'
import { BASE_URL, SITES_URL } from '../helpers/env.js'
import { assetCss, indexHtml, makeSiteZip, uniqueMarker } from '../helpers/fixtures.js'

// Scenario 2: published content is served from the dedicated serving origin
// (§8) with no CSP, while the dashboard origin only redirects there.

test('published site is served from the serving origin without a CSP', async ({ request }) => {
  const marker = uniqueMarker('public')
  const site = await deploySite(request, makeSiteZip(marker), marker)
  expect(site.url).toBe(`${SITES_URL}/s/${site.siteId}/`)

  const index = await request.get(site.url)
  expect(index.status()).toBe(200)
  expect(await index.text()).toBe(indexHtml(marker))
  expect(index.headers()['content-type']).toContain('text/html')
  expect(index.headers()['x-content-type-options']).toBe('nosniff')
  expect(index.headers()['content-security-policy']).toBeUndefined()

  const asset = await request.get(`${site.url}assets/app.css`)
  expect(asset.status()).toBe(200)
  expect(await asset.text()).toBe(assetCss(marker))
  expect(asset.headers()['content-security-policy']).toBeUndefined()
})

test('the dashboard origin redirects /s/* to the serving origin', async ({ request }) => {
  const marker = uniqueMarker('split')
  const site = await deploySite(request, makeSiteZip(marker), marker)

  const redirect = await request.get(`/s/${site.siteId}/`, { maxRedirects: 0 })
  expect(redirect.status()).toBe(308)
  expect(redirect.headers().location).toBe(site.url)

  // The serving origin exposes nothing but /s/*.
  const api = await request.get(`${SITES_URL}/api/me`)
  expect(api.status()).toBe(404)
  const spa = await request.get(`${SITES_URL}/`)
  expect(spa.status()).toBe(404)

  // /healthz answers on both origins (Cloud Run probes).
  for (const origin of [BASE_URL, SITES_URL]) {
    const health = await request.get(`${origin}/healthz`)
    expect(health.status(), origin).toBe(200)
  }
})
