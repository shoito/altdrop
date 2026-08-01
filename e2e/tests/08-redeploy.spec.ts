import { DAY_MS, DEFAULT_EXPIRY_DAYS } from '@altdrop/shared/limits'
import { expect, test } from '@playwright/test'
import { apiAs, deploySite, listSites } from '../helpers/api.js'
import { BOB } from '../helpers/auth.js'
import { indexHtml, makeSiteZip, uniqueMarker } from '../helpers/fixtures.js'
import { pickZip, siteRow, waitForPublished } from '../helpers/ui.js'

// Scenario 8: redeploy replaces the content at the SAME URL and resets
// expires-at to now + 30 days. Bob may not redeploy alice's site.

test('redeploy serves new content at the same URL and resets expiry', async ({
  page,
  playwright,
  request,
}) => {
  const marker = uniqueMarker('redeploy')
  const markerV2 = `${marker}-v2`
  const site = await deploySite(request, makeSiteZip(marker), marker)

  // Push expiry out first so the redeploy reset is observable.
  const extended = await request.patch(`/api/sites/${site.siteId}`, { data: { extendDays: 30 } })
  expect(extended.ok()).toBeTruthy()
  const extendedExpiry = Date.parse(site.expiresAt) + 30 * DAY_MS

  await page.goto('/')
  await siteRow(page, marker).getByRole('button', { name: '再デプロイ' }).click()
  await expect(page.locator('.redeploy-banner')).toContainText('再デプロイ対象')
  const redeployStartedAt = Date.now()
  await pickZip(page, makeSiteZip(markerV2), `${markerV2}.zip`)

  const publishedId = await waitForPublished(page)
  expect(publishedId).toBe(site.siteId)

  // Same URL, new content.
  const served = await request.get(`/s/${site.siteId}/`)
  expect(served.status()).toBe(200)
  expect(await served.text()).toBe(indexHtml(markerV2))

  // expires-at was reset to ~now + 30 days (i.e. below the extended value).
  const listed = (await listSites(request)).find((s) => s.siteId === site.siteId)
  const newExpiry = Date.parse(listed?.expiresAt ?? '')
  expect(newExpiry).toBeLessThan(extendedExpiry)
  expect(newExpiry).toBeGreaterThanOrEqual(redeployStartedAt + DEFAULT_EXPIRY_DAYS * DAY_MS)
  expect(newExpiry).toBeLessThan(Date.now() + DEFAULT_EXPIRY_DAYS * DAY_MS + 60_000)

  // Bob cannot redeploy alice's site.
  const bob = await apiAs(playwright, BOB)
  const forbidden = await bob.post(`/api/sites/${site.siteId}/redeploy`, {
    data: { zipBytes: 1024 },
  })
  expect(forbidden.status()).toBe(403)
  await bob.dispose()
})
