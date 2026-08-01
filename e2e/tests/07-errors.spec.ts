import { MAX_ZIP_BYTES } from '@altdrop/shared/limits'
import { expect, test } from '@playwright/test'
import { createAndUpload, listSites } from '../helpers/api.js'
import { SITES_URL } from '../helpers/env.js'
import { makeNoIndexZip, makeZipSlipZip, uniqueMarker } from '../helpers/fixtures.js'
import { pickZip } from '../helpers/ui.js'

// Scenario 7: rejection paths. Exhaustive attack coverage lives in unit
// tests; here we only verify the rejection reaches the user.

test('zip slip archive is rejected at finalize with 4xx', async ({ request }) => {
  const marker = uniqueMarker('zipslip')
  const siteId = await createAndUpload(request, makeZipSlipZip(), marker)

  const finalized = await request.post(`/api/sites/${siteId}/finalize`)
  expect(finalized.status()).toBe(400)

  // Nothing got published.
  const served = await request.get(`${SITES_URL}/s/${siteId}/`)
  expect(served.status()).toBe(404)
})

test('zip without index.html errors immediately, before any upload', async ({ page, request }) => {
  const before = (await listSites(request)).length

  await page.goto('/')
  await pickZip(page, makeNoIndexZip(), 'no-index.zip')

  await expect(page.locator('.banner-error')).toContainText(
    'zip の中に index.html が見つかりません',
  )

  // The pre-check fails before POST /api/sites, so no site was created.
  expect((await listSites(request)).length).toBe(before)
})

test('creating a site above MAX_ZIP_BYTES returns 413', async ({ request }) => {
  const res = await request.post('/api/sites', {
    data: { title: 'too-big', zipBytes: MAX_ZIP_BYTES + 1 },
  })
  expect(res.status()).toBe(413)
})
