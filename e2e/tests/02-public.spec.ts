import { expect, test } from '@playwright/test'
import { deploySite } from '../helpers/api.js'
import { assetCss, indexHtml, makeSiteZip, uniqueMarker } from '../helpers/fixtures.js'

// Scenario 2: published content is served under /s/{siteId}/ with the
// sandbox CSP applied.

test('published site is served with sandbox CSP', async ({ request }) => {
  const marker = uniqueMarker('public')
  const site = await deploySite(request, makeSiteZip(marker), marker)

  const index = await request.get(`/s/${site.siteId}/`)
  expect(index.status()).toBe(200)
  expect(await index.text()).toBe(indexHtml(marker))
  expect(index.headers()['content-type']).toContain('text/html')

  const csp = index.headers()['content-security-policy'] ?? ''
  expect(csp).toContain('sandbox')
  expect(csp).not.toContain('allow-same-origin')

  const asset = await request.get(`/s/${site.siteId}/assets/app.css`)
  expect(asset.status()).toBe(200)
  expect(await asset.text()).toBe(assetCss(marker))
  expect(asset.headers()['content-security-policy'] ?? '').toContain('sandbox')
})
