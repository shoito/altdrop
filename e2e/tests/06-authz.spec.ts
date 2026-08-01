import { expect, test } from '@playwright/test'
import { apiAs, deploySite } from '../helpers/api.js'
import { asUser, BOB } from '../helpers/auth.js'
import { makeSiteZip, uniqueMarker } from '../helpers/fixtures.js'
import { siteRow } from '../helpers/ui.js'

// Scenario 6: bob cannot modify alice's site — PATCH / DELETE / redeploy all
// return 403, and bob's UI never shows the site (so no action buttons).

test('another user cannot modify or even list an owned site', async ({
  playwright,
  browser,
  request,
}) => {
  const marker = uniqueMarker('authz')
  const site = await deploySite(request, makeSiteZip(marker), marker)

  const bob = await apiAs(playwright, BOB)
  const patched = await bob.patch(`/api/sites/${site.siteId}`, { data: { extendDays: 30 } })
  expect(patched.status()).toBe(403)
  const redeployed = await bob.post(`/api/sites/${site.siteId}/redeploy`, {
    data: { zipBytes: 1024 },
  })
  expect(redeployed.status()).toBe(403)
  const deleted = await bob.delete(`/api/sites/${site.siteId}`)
  expect(deleted.status()).toBe(403)
  await bob.dispose()

  // Bob's dashboard does not list alice's site at all, so no action buttons
  // are ever rendered for it.
  const bobContext = await browser.newContext({
    baseURL: 'http://localhost:8787',
    extraHTTPHeaders: asUser(BOB),
  })
  const bobPage = await bobContext.newPage()
  await bobPage.goto('/')
  await expect(bobPage.locator('main')).toContainText(/サイトはまだありません|タイトル/)
  await expect(siteRow(bobPage, marker)).toHaveCount(0)
  await bobContext.close()

  // The site is untouched: still served for everyone.
  const served = await request.get(`/s/${site.siteId}/`)
  expect(served.status()).toBe(200)
})
