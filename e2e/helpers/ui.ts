import { Buffer } from 'node:buffer'
import { SITE_ID_PATTERN } from '@altdrop/shared/meta-keys'
import { expect, type Page } from '@playwright/test'
import { SITES_URL } from './env.js'

// SITE_ID_PATTERN is anchored; drop the anchors to embed it in a URL pattern.
const SITE_ID_SOURCE = SITE_ID_PATTERN.source.replace(/^\^|\$$/g, '')

/** The hidden zip / HTML picker input on the dashboard. */
export function filePicker(page: Page) {
  return page.locator('input[type="file"][accept=".zip,.html,.htm"]')
}

/** Feed a zip to the picker. */
export async function pickZip(page: Page, zip: Uint8Array, fileName = 'site.zip'): Promise<void> {
  await filePicker(page).setInputFiles({
    name: fileName,
    mimeType: 'application/zip',
    buffer: Buffer.from(zip),
  })
}

/**
 * Wait for the link slip and return the new siteId from its URL.
 * The link is an absolute URL on the site-serving origin (§8).
 */
export async function waitForPublished(page: Page): Promise<string> {
  const slip = page.locator('.link-slip')
  await expect(slip).toBeVisible({ timeout: 30_000 })
  const href = await slip.locator('a.link-slip-url').getAttribute('href')
  const match = href?.match(new RegExp(`^${SITES_URL}/s/(${SITE_ID_SOURCE})/$`))
  expect(match, `unexpected published link: ${href}`).toBeTruthy()
  return (match as RegExpMatchArray)[1] as string
}

/** Locate the site table row for the given title. */
export function siteRow(page: Page, title: string) {
  return page.locator('tbody tr', { hasText: title })
}
