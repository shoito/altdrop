import { Buffer } from 'node:buffer'
import { expect, type Page } from '@playwright/test'

/** Feed a zip to the hidden ".zip picker" input on the dashboard. */
export async function pickZip(page: Page, zip: Uint8Array, fileName = 'site.zip'): Promise<void> {
  await page.locator('input[type="file"][accept=".zip"]').setInputFiles({
    name: fileName,
    mimeType: 'application/zip',
    buffer: Buffer.from(zip),
  })
}

/** Wait for the "published" message and return the new siteId from its link. */
export async function waitForPublished(page: Page): Promise<string> {
  const done = page.locator('p', { hasText: '公開しました' })
  await expect(done).toBeVisible({ timeout: 30_000 })
  const href = await done.locator('a').getAttribute('href')
  const match = href?.match(/^\/s\/([a-z0-9]{20})\/$/)
  expect(match).toBeTruthy()
  return (match as RegExpMatchArray)[1] as string
}

/** Locate the site table row for the given title. */
export function siteRow(page: Page, title: string) {
  return page.locator('tbody tr', { hasText: title })
}
