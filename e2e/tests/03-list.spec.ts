import { expect, test } from '@playwright/test'
import { apiAs, deploySite, listSites } from '../helpers/api.js'
import { ADMIN, ALICE, asUser, BOB } from '../helpers/auth.js'
import { makeSiteZip, uniqueMarker } from '../helpers/fixtures.js'
import { siteRow } from '../helpers/ui.js'

// Scenario 3: list scoping. alice sees only her own sites; admin sees
// everyone's under /all; non-admin scope=all is rejected.

const aliceMarker = uniqueMarker('list-alice')
const bobMarker = uniqueMarker('list-bob')

// beforeAll only receives worker-scoped fixtures, so build request contexts
// from the `playwright` fixture instead of the per-test `request` one.
test.beforeAll(async ({ playwright }) => {
  const alice = await apiAs(playwright, ALICE)
  const bob = await apiAs(playwright, BOB)
  await deploySite(alice, makeSiteZip(aliceMarker), aliceMarker)
  await deploySite(bob, makeSiteZip(bobMarker), bobMarker)
  await alice.dispose()
  await bob.dispose()
})

test('alice sees her own sites only, and no admin tab', async ({ page }) => {
  await page.goto('/')
  await expect(siteRow(page, aliceMarker)).toBeVisible()
  await expect(siteRow(page, bobMarker)).toHaveCount(0)
  await expect(page.getByRole('link', { name: '全サイト' })).toHaveCount(0)
})

test('non-admin scope=all API call is rejected with 403', async ({ request }) => {
  const res = await request.get('/api/sites?scope=all')
  expect(res.status()).toBe(403)
})

test.describe('as admin', () => {
  test.use({ extraHTTPHeaders: asUser(ADMIN) })

  test('admin sees other users sites in the "all" view', async ({ page }) => {
    await page.goto('/all')
    await expect(siteRow(page, bobMarker)).toBeVisible()
    await expect(siteRow(page, aliceMarker)).toBeVisible()
  })
})

test('admin scope=all API includes bob and alice sites', async ({ playwright }) => {
  const admin = await apiAs(playwright, ADMIN)
  const titles = (await listSites(admin, 'all')).map((s) => s.title)
  expect(titles).toContain(aliceMarker)
  expect(titles).toContain(bobMarker)
  await admin.dispose()
})
