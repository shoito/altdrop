import type { SiteSummary } from '@altdrop/shared/schemas'
import { expect, test } from '@playwright/test'
import { apiAs, deploySite, listSites } from '../helpers/api.js'
import { BOB } from '../helpers/auth.js'
import { indexHtml, makeSiteZip, uniqueMarker } from '../helpers/fixtures.js'
import { pickZip, siteRow, waitForPublished } from '../helpers/ui.js'

// Scenario 8: redeploy replaces the content at the SAME URL and
// keeps an extended expiry. Bob may not redeploy alice's site.

test('redeploy serves new content at the same URL and keeps the extended expiry', async ({
  page,
  playwright,
  request,
}) => {
  const marker = uniqueMarker('redeploy')
  const markerV2 = `${marker}-v2`
  const site = await deploySite(request, makeSiteZip(marker), marker)

  // Push expiry beyond the default 30 days first.
  const extended = await request.patch(`/api/sites/${site.siteId}`, { data: { extendDays: 30 } })
  expect(extended.ok()).toBeTruthy()
  const extendedExpiry = ((await extended.json()) as { site: SiteSummary }).site.expiresAt

  await page.goto('/')
  await siteRow(page, marker).getByRole('button', { name: '再デプロイ' }).click()
  await expect(page.locator('.banner-notice')).toContainText('URL も期限も変わりません')
  await pickZip(page, makeSiteZip(markerV2), `${markerV2}.zip`)

  const publishedId = await waitForPublished(page)
  expect(publishedId).toBe(site.siteId)

  // Same URL, new content.
  const served = await request.get(site.url)
  expect(served.status()).toBe(200)
  expect(await served.text()).toBe(indexHtml(markerV2))

  // The extension survives the redeploy (ADR-0024).
  const listed = (await listSites(request)).find((s) => s.siteId === site.siteId)
  expect(listed?.expiresAt).toBe(extendedExpiry)

  // Bob cannot redeploy alice's site.
  const bob = await apiAs(playwright, BOB)
  const forbidden = await bob.post(`/api/sites/${site.siteId}/redeploy`, {
    data: { zipBytes: 1024 },
  })
  expect(forbidden.status()).toBe(403)
  await bob.dispose()
})
