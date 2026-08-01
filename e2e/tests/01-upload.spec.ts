import { expect, test } from '@playwright/test'
import { SITES_URL } from '../helpers/env.js'
import { makeSiteZip, uniqueMarker } from '../helpers/fixtures.js'
import { pickZip, siteRow, waitForPublished } from '../helpers/ui.js'

// Scenario 1: upload a zip through the drop zone (file picker path) and see
// the published site URL.

test('zip upload via the dashboard publishes a site', async ({ page }) => {
  const marker = uniqueMarker('upload')
  const zip = makeSiteZip(marker)

  await page.goto('/')
  await pickZip(page, zip, `${marker}.zip`)

  const siteId = await waitForPublished(page)

  // The new site appears in "my sites" with an open link to the same URL on
  // the site-serving origin.
  const row = siteRow(page, marker)
  await expect(row).toBeVisible()
  await expect(row.getByRole('link', { name: '開く' })).toHaveAttribute(
    'href',
    `${SITES_URL}/s/${siteId}/`,
  )
})
