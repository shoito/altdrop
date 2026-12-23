import { Buffer } from 'node:buffer'
import { expect, test } from '@playwright/test'
import { strToU8, zipSync } from 'fflate'
import { createAndUpload, deploySite, listSites } from '../helpers/api.js'
import { uniqueMarker } from '../helpers/fixtures.js'
import { filePicker, siteRow, waitForPublished } from '../helpers/ui.js'

// Scenario 9: what people actually drop — one HTML file, a Finder zip, a
// bundler's default build — opens in a real browser without preparation.

test('a lone HTML file is published under its own title', async ({ page, request }) => {
  const marker = uniqueMarker('single')
  await page.goto('/')
  await filePicker(page).setInputFiles({
    name: 'ai-output.html',
    mimeType: 'text/html',
    buffer: Buffer.from(`<title>${marker}</title><h1>一枚もの</h1>`),
  })
  const siteId = await waitForPublished(page)
  await expect(siteRow(page, marker)).toBeVisible()

  const site = (await listSites(request)).find((s) => s.siteId === siteId)
  await page.goto(site?.url ?? '')
  await expect(page.getByRole('heading')).toHaveText('一枚もの')
})

test('a Finder zip with root-absolute assets runs in the browser', async ({ page, request }) => {
  const marker = uniqueMarker('vite')
  const zip = zipSync({
    'dist/index.html': strToU8(
      '<!doctype html><meta charset="utf-8"><title>v</title>' +
        '<link rel="stylesheet" crossorigin href="/assets/app.css">' +
        '<div id="root"></div><script type="module" crossorigin src="/assets/app.js"></script>',
    ),
    // A static import, a dynamic import, a fetch and a CSS url(): each one is
    // requested by a different kind of referrer.
    'dist/assets/app.js': strToU8(
      "import { a } from './dep.js'; const { b } = await import('/assets/lazy.js');" +
        "const { c } = await (await fetch('/data.json')).json();" +
        "document.getElementById('root').textContent = [a, b, c].join('-')",
    ),
    'dist/assets/dep.js': strToU8("export const a = 'static'"),
    'dist/assets/lazy.js': strToU8("export const b = 'dynamic'"),
    'dist/data.json': strToU8('{"c":"fetched"}'),
    'dist/assets/app.css': strToU8('#root{color:rgb(1,2,3);background:url(/bg.svg)}'),
    'dist/bg.svg': strToU8('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    '__MACOSX/dist/._index.html': strToU8('x'),
  })
  const site = await deploySite(request, zip, marker)

  const failed: string[] = []
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) failed.push(r.url())
  })
  await page.goto(site.url)
  await expect(page.locator('#root')).toHaveText('static-dynamic-fetched')
  await expect(page.locator('#root')).toHaveCSS('color', 'rgb(1, 2, 3)')
  expect(failed).toEqual([])
})

test('a stalled upload can be thrown away from the ledger', async ({ page, request }) => {
  const marker = uniqueMarker('stalled')
  await createAndUpload(request, zipSync({ 'a.txt': strToU8('x') }), marker)

  await page.goto('/')
  const row = siteRow(page, marker)
  await expect(row).toContainText('アップロード中')
  await row.getByRole('button', { name: '削除' }).click()
  await expect(page.getByRole('dialog')).toContainText('アップロードは取り消され')
  await page.getByRole('button', { name: '削除する' }).click()
  await expect(row).toHaveCount(0)
})
