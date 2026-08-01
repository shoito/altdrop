import { Buffer } from 'node:buffer'
import { SITE_ID_PATTERN } from '@altdrop/shared/meta-keys'
import { expect, type Page } from '@playwright/test'
import { SITES_URL } from './env.js'

// SITE_ID_PATTERN is anchored; drop the anchors to embed it in a URL pattern.
const SITE_ID_SOURCE = SITE_ID_PATTERN.source.replace(/^\^|\$$/g, '')

/** Feed a zip to the hidden ".zip picker" input on the dashboard. */
export async function pickZip(page: Page, zip: Uint8Array, fileName = 'site.zip'): Promise<void> {
  await page.locator('input[type="file"][accept=".zip"]').setInputFiles({
    name: fileName,
    mimeType: 'application/zip',
    buffer: Buffer.from(zip),
  })
}

/**
 * Wait for the claim ticket and return the new siteId from its URL.
 * The link is an absolute URL on the site-serving origin (§8).
 */
export async function waitForPublished(page: Page): Promise<string> {
  const ticket = page.locator('.ticket')
  await expect(ticket).toBeVisible({ timeout: 30_000 })
  const href = await ticket.locator('a.ticket-url').getAttribute('href')
  const match = href?.match(new RegExp(`^${SITES_URL}/s/(${SITE_ID_SOURCE})/$`))
  expect(match, `unexpected published link: ${href}`).toBeTruthy()
  return (match as RegExpMatchArray)[1] as string
}

/** Locate the site table row for the given title. */
export function siteRow(page: Page, title: string) {
  return page.locator('tbody tr', { hasText: title })
}
