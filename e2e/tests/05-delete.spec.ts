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

  // Confirm dialog: names the site, states that deletion is irreversible, and
  // repeats the row's verb on the confirm button.
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText(marker)
  await expect(dialog).toContainText('元に戻せません')
  await dialog.getByRole('button', { name: '削除する' }).click()

  await expect(siteRow(page, marker)).toHaveCount(0)

  const served = await request.get(site.url)
  expect(served.status()).toBe(404)
})
