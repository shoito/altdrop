import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MemoryStorage } from '@altdrop/storage/memory'
import { zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../src/server/lib/errors.js'
import { extractZipToStorage } from '../../src/server/lib/extract.js'
import { makeZipBuffer } from '../helpers/app.js'

// Pipeline tests with real zip bytes (built via fflate) going through yauzl.

const SITE_ID = 'a'.repeat(20)

let dir: string
let storage: MemoryStorage

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'altdrop-test-'))
  storage = new MemoryStorage()
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function zipFile(name: string, data: Uint8Array): Promise<string> {
  const path = join(dir, name)
  await writeFile(path, data)
  return path
}

describe('extractZipToStorage', () => {
  it('extracts a valid site with content types', async () => {
    const zipPath = await zipFile(
      'ok.zip',
      makeZipBuffer({
        'index.html': '<h1>hi</h1>',
        'assets/app.js': 'console.log(1)',
        'data.bin': new Uint8Array([1, 2, 3]),
      }),
    )
    const result = await extractZipToStorage({ zipPath, storage, siteId: SITE_ID })
    expect(result.fileCount).toBe(3)
    expect(result.totalBytes).toBeGreaterThan(0)

    const index = await storage.getInfo(`sites/${SITE_ID}/index.html`)
    expect(index?.contentType).toBe('text/html')
    const js = await storage.getInfo(`sites/${SITE_ID}/assets/app.js`)
    expect(js?.contentType).toContain('javascript')
    const bin = await storage.getInfo(`sites/${SITE_ID}/data.bin`)
    expect(bin?.contentType).toBe('application/octet-stream')
  })

  it('strips a single top-level directory', async () => {
    const zipPath = await zipFile(
      'dist.zip',
      makeZipBuffer({ 'dist/index.html': 'x', 'dist/css/site.css': 'y' }),
    )
    await extractZipToStorage({ zipPath, storage, siteId: SITE_ID })
    expect(await storage.read(`sites/${SITE_ID}/index.html`)).not.toBeNull()
    expect(await storage.read(`sites/${SITE_ID}/css/site.css`)).not.toBeNull()
    expect(await storage.read(`sites/${SITE_ID}/dist/index.html`)).toBeNull()
  })

  it('rejects a zip without root index.html BEFORE uploading anything', async () => {
    const zipPath = await zipFile('noindex.zip', makeZipBuffer({ 'style.css': 'x' }))
    await expect(extractZipToStorage({ zipPath, storage, siteId: SITE_ID })).rejects.toMatchObject({
      status: 400,
      code: 'missing_index_html',
    })
    expect(storage.objects.size).toBe(0)
  })

  it('rejects a zip-slip archive with 400 and uploads nothing', async () => {
    const zipPath = await zipFile(
      'slip.zip',
      makeZipBuffer({ 'index.html': 'x', '../evil.txt': 'pwned' }),
    )
    await expect(extractZipToStorage({ zipPath, storage, siteId: SITE_ID })).rejects.toBeInstanceOf(
      ApiError,
    )
    expect(storage.objects.size).toBe(0)
  })

  it('rejects a symlink entry', async () => {
    // Unix symlink: S_IFLNK (0xa000) in the high 16 bits of external attrs.
    const zipPath = await zipFile(
      'symlink.zip',
      makeZipBuffer(
        { 'index.html': 'x', link: '/etc/passwd' },
        { link: { attrs: 0o120777 << 16, os: 3 } },
      ),
    )
    await expect(extractZipToStorage({ zipPath, storage, siteId: SITE_ID })).rejects.toMatchObject({
      status: 400,
      code: 'symlink',
    })
    expect(storage.objects.size).toBe(0)
  })

  it('last duplicate entry wins', async () => {
    // fflate deduplicates object keys, so append a second local entry by
    // concatenating two archives is not possible; emulate with case-only dup.
    const zipPath = await zipFile(
      'dup.zip',
      makeZipBuffer({ 'INDEX.html': 'first', 'index.html': 'second' }),
    )
    await extractZipToStorage({ zipPath, storage, siteId: SITE_ID })
    const data = await storage.read(`sites/${SITE_ID}/index.html`)
    expect(new TextDecoder().decode(data ?? new Uint8Array())).toBe('second')
    expect(await storage.read(`sites/${SITE_ID}/INDEX.html`)).toBeNull()
  })

  it('rejects a corrupt file with 400', async () => {
    const zipPath = await zipFile('broken.zip', new TextEncoder().encode('this is not a zip'))
    await expect(extractZipToStorage({ zipPath, storage, siteId: SITE_ID })).rejects.toMatchObject({
      status: 400,
      code: 'zip_invalid',
    })
  })

  it('never uploads .git, .env or OS metadata', async () => {
    const zipPath = await zipFile(
      'project.zip',
      makeZipBuffer({ 'index.html': 'x', '.env': 'KEY=1', '.git/config': 'y', '.DS_Store': 'z' }),
    )
    const result = await extractZipToStorage({ zipPath, storage, siteId: SITE_ID })
    expect(result.fileCount).toBe(1)
    expect(storage.names()).toEqual([`sites/${SITE_ID}/index.html`])
  })

  it.each([
    ['UTF-8', [0xe8, 0xa1, 0xa8]],
    ['Shift_JIS', [0x95, 0x5c]],
  ])('restores unflagged %s file names', async (_encoding, bytes) => {
    // Pad with ASCII so the replacement keeps the length recorded in the zip.
    const placeholder = 'Z'.repeat(bytes.length)
    const zip = Buffer.from(makeZipBuffer({ 'index.html': 'x', [`${placeholder}.txt`]: 'y' }))
    for (let at = zip.indexOf(placeholder); at >= 0; at = zip.indexOf(placeholder)) {
      Buffer.from(bytes).copy(zip, at)
    }
    const zipPath = await zipFile('names.zip', zip)
    const result = await extractZipToStorage({ zipPath, storage, siteId: SITE_ID })
    expect(result.objectNames).toContain(`sites/${SITE_ID}/表.txt`)
  })

  it('declares UTF-8 only for text that provably is', async () => {
    const zipPath = await zipFile(
      'charset.zip',
      makeZipBuffer({
        'index.html': '<h1>こんにちは</h1>',
        'ascii.txt': 'hello',
        'sjis.txt': new Uint8Array([0x95, 0x5c, 0x8e, 0x86]),
      }),
    )
    await extractZipToStorage({ zipPath, storage, siteId: SITE_ID })
    const type = async (name: string) =>
      (await storage.getInfo(`sites/${SITE_ID}/${name}`))?.contentType
    expect(await type('index.html')).toBe('text/html; charset=utf-8')
    expect(await type('ascii.txt')).toBe('text/plain')
    expect(await type('sjis.txt')).toBe('text/plain')
  })

  it('rejects a damaged entry before uploading anything', async () => {
    const files: Record<string, string> = { 'index.html': 'x' }
    for (let i = 0; i < 20; i += 1) files[`f${i}.txt`] = 'content '.repeat(200)
    const zip = Buffer.from(makeZipBuffer(files))
    const at = zip.indexOf('f7.txt') + 'f7.txt'.length
    zip.fill(0xff, at, at + 8)
    const zipPath = await zipFile('damaged.zip', zip)
    await expect(extractZipToStorage({ zipPath, storage, siteId: SITE_ID })).rejects.toMatchObject({
      status: 400,
    })
    expect(storage.objects.size).toBe(0)
  })

  it('rejects contents that do not match their checksum', async () => {
    // Stored (level 0) data has no structure of its own to break.
    const zip = Buffer.from(zipSync({ 'index.html': [Buffer.from('original'), { level: 0 }] }))
    zip.write('tampered', zip.indexOf('original'))
    const zipPath = await zipFile('crc.zip', zip)
    await expect(extractZipToStorage({ zipPath, storage, siteId: SITE_ID })).rejects.toMatchObject({
      code: 'zip_invalid',
    })
    expect(storage.objects.size).toBe(0)
  })

  it('stops writing once a storage error has surfaced', async () => {
    const files: Record<string, string> = { 'index.html': 'x' }
    for (let i = 0; i < 50; i += 1) files[`f${i}.txt`] = 'x'
    const zipPath = await zipFile('many.zip', makeZipBuffer(files))
    vi.spyOn(storage, 'save').mockRejectedValueOnce(new Error('gcs down'))
    await expect(extractZipToStorage({ zipPath, storage, siteId: SITE_ID })).rejects.toThrow(
      'gcs down',
    )
    const written = storage.objects.size
    expect(written).toBeLessThan(10)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(storage.objects.size).toBe(written)
  })
})
