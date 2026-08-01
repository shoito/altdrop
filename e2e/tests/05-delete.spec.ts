import { expect, test } from '@playwright/test'
import { deploySite } from '../helpers/api.js'
import { makeSiteZip, uniqueMarker } from '../helpers/fixtures.js'
import { siteRow } from '../helpers/ui.js'

// Scenario 5: deleting a site removes it from the list and the public URL
// 404s immediately (single instance + meta-cache invalidation).

test('deleting a site removes it and its URL 404s immediately', async ({ page, request }) => {
  const marker = uniqueMarker('delete')
  const site = await deploySite(request, makeSiteZip(marker), marker)

  await page.goto('/')
  const row = siteRow(page, marker)
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: '削除' }).click()

  // Confirm dialog.
  await expect(page.getByText('を削除します。よろしいですか?')).toBeVisible()
  await page.getByRole('button', { name: 'OK' }).click()

  await expect(siteRow(page, marker)).toHaveCount(0)

  const served = await request.get(`/s/${site.siteId}/`)
  expect(served.status()).toBe(404)
})
