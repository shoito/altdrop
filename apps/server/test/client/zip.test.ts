import { strToU8, unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { atExpiryCap } from '../../src/client/lib/format.js'
import {
  collectInputFiles,
  htmlTitle,
  listZipEntries,
  makeZip,
  precheckEntries,
} from '../../src/client/lib/zip.js'

const file = (path: string, content = 'x'): File => {
  const f = new File([content], path.split('/').pop() ?? path)
  Object.defineProperty(f, 'webkitRelativePath', { value: path })
  // jsdom's File lacks arrayBuffer() in some versions.
  Object.defineProperty(f, 'arrayBuffer', { value: async () => strToU8(content).slice().buffer })
  return f
}

describe('folder selection', () => {
  it('leaves secrets and VCS data out of the upload', () => {
    const picked = ['app/index.html', 'app/.env', 'app/.git/HEAD', 'app/.DS_Store'].map((p) =>
      file(p),
    )
    const files = collectInputFiles(picked as unknown as FileList)
    expect(files.map((f) => f.path)).toEqual(['app/index.html'])
  })

  it('deflates text so large folders fit under the cap', async () => {
    const text = 'const a = 1;\n'.repeat(5000)
    const zip = await makeZip([{ path: 'app.js', file: file('app.js', text) }])
    expect(zip.byteLength).toBeLessThan(text.length / 10)
    expect(new TextDecoder().decode(unzipSync(zip)['app.js'])).toBe(text)
  })
})

describe('pre-check', () => {
  it('accepts a zip made by Finder', async () => {
    const zip = zipSync({
      'site/index.html': strToU8('x'),
      '__MACOSX/site/._index.html': strToU8('y'),
    })
    expect(precheckEntries(await listZipEntries(zip))).toBeNull()
  })

  it('does not mistake a Shift_JIS trail byte for a path separator', async () => {
    const zip = zipSync({ 'index.html': strToU8('x'), 'ZZ.png': strToU8('y') })
    // Overwrite the placeholder name with 表 (0x95 0x5C) in both headers.
    for (let i = 0; i < zip.length - 5; i += 1) {
      if (zip[i] === 0x5a && zip[i + 1] === 0x5a && zip[i + 2] === 0x2e) zip.set([0x95, 0x5c], i)
    }
    const entries = await listZipEntries(zip)
    expect(entries.map((e) => e.name)).toContain('表.png')
    expect(precheckEntries(entries)).toBeNull()
  })
})

describe('htmlTitle', () => {
  it.each([
    ['<title> 月次 &amp; レポート </title>', 'a.html', '月次 & レポート'],
    ['<h1>no title</h1>', 'report.HTML', 'report'],
    ['<title>\uFFFD\uFFFD</title>', '資料.htm', '資料'],
  ])('%s -> %s', (html, name, expected) => expect(htmlTitle(html, name)).toBe(expected))

  it('stays within the title limit', () => {
    expect(htmlTitle(`<title>${'あ'.repeat(300)}</title>`, 'a.html')).toHaveLength(200)
  })
})

describe('atExpiryCap', () => {
  const now = new Date('2026-08-01T00:00:00Z')
  it.each([
    ['2026-10-30T00:00:00Z', true], // 90 days ahead
    ['2026-10-28T00:00:00Z', false], // 88 days ahead
  ])('%s -> %s', (expiresAt, expected) => expect(atExpiryCap(expiresAt, now)).toBe(expected))
})
