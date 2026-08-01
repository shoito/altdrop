import { DAY_MS, DEFAULT_EXPIRY_DAYS } from '@altdrop/shared/limits'
import { expect, test } from '@playwright/test'
import { deploySite, listSites, readGcsMeta } from '../helpers/api.js'
import { makeSiteZip, uniqueMarker } from '../helpers/fixtures.js'
import { siteRow } from '../helpers/ui.js'

// Scenario 4: the "+30日" button extends expires-at, visible in the UI, the
// API, and the raw GCS metadata.

test('extending a site pushes expires-at forward by 30 days', async ({ page, request }) => {
  const marker = uniqueMarker('extend')
  const site = await deploySite(request, makeSiteZip(marker), marker)
  const before = Date.parse(site.expiresAt)

  await page.goto('/')
  const row = siteRow(page, marker)
  const expiryCellBefore = await row.locator('td').nth(4).innerText()
  await row.getByRole('button', { name: '+30日' }).click()

  // UI: the expiry cell re-renders with the new date after refetch.
  const expectedIso = new Date(before + DEFAULT_EXPIRY_DAYS * DAY_MS).toISOString()
  const expectedText = new Date(expectedIso).toLocaleDateString('ja-JP')
  await expect(row.locator('td').nth(4)).toHaveText(expectedText)
  expect(expectedText).not.toBe(expiryCellBefore)

  // API: expires-at moved forward by exactly 30 days.
  const listed = (await listSites(request)).find((s) => s.siteId === site.siteId)
  expect(listed).toBeTruthy()
  expect(Date.parse(listed?.expiresAt ?? '')).toBe(before + DEFAULT_EXPIRY_DAYS * DAY_MS)

  // Raw GCS metadata agrees.
  const meta = await readGcsMeta(site.siteId)
  expect(Date.parse(meta['expires-at'] ?? '')).toBe(before + DEFAULT_EXPIRY_DAYS * DAY_MS)
})
