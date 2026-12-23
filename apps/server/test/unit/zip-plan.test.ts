import {
  MAX_FILE_COUNT,
  MAX_SINGLE_FILE_BYTES,
  MAX_UNCOMPRESSED_BYTES,
} from '@altdrop/shared/limits'
import { describe, expect, it } from 'vitest'
import {
  type PathRejectReason,
  planZipEntries,
  type RawZipEntry,
  validateEntryPath,
} from '../../src/shared/zip-plan.js'

function entry(path: string, overrides: Partial<RawZipEntry> = {}): RawZipEntry {
  return {
    path,
    uncompressedSize: 10,
    isDirectory: false,
    isSymlink: false,
    index: 0,
    ...overrides,
  }
}

function entries(...paths: string[]): RawZipEntry[] {
  return paths.map((path, index) => entry(path, { index }))
}

describe('validateEntryPath', () => {
  // Table-driven rejection cases (zip slip and friends).
  it.each<[string, PathRejectReason]>([
    ['', 'empty'],
    ['../x', 'bad-segment'],
    ['a/../../x', 'bad-segment'],
    ['./x', 'bad-segment'],
    ['a/./b', 'bad-segment'],
    ['a//b', 'bad-segment'],
    ['/etc/passwd', 'absolute'],
    ['C:\\x', 'backslash'],
    ['C:/x', 'drive-letter'],
    ['a\\b.txt', 'backslash'],
    ['a/\u0000nul.txt', 'control-char'],
    ['a/\u001fctl.txt', 'control-char'],
    ['a/\u007fdel.txt', 'control-char'],
    [`${'a'.repeat(501)}.txt`, 'too-long'],
    [`${'あ'.repeat(170)}.txt`, 'too-long'], // 512 bytes in UTF-8
  ])('rejects %j with %s', (path, reason) => {
    expect(validateEntryPath(path)).toEqual({ ok: false, reason })
  })

  it.each([['index.html'], ['assets/app-1.js'], ['日本語/ファイル.txt'], ['a'.repeat(500)]])(
    'accepts %j',
    (path) => {
      const result = validateEntryPath(path)
      expect(result.ok).toBe(true)
    },
  )

  it('normalizes to NFC', () => {
    const nfd = 'cafe\u0301.txt' // e + combining acute
    const result = validateEntryPath(nfd)
    expect(result).toEqual({ ok: true, path: 'café.txt' })
  })
})

describe('planZipEntries', () => {
  it('accepts a flat site with index.html', () => {
    const result = planZipEntries(entries('index.html', 'style.css'))
    if (!result.ok) throw new Error('expected ok')
    expect(result.plan.strippedPrefix).toBeNull()
    expect(result.plan.files.map((f) => f.targetPath).sort()).toEqual(['index.html', 'style.css'])
  })

  it('skips directory entries', () => {
    const result = planZipEntries([
      entry('dir/', { isDirectory: true }),
      entry('sub/', { isDirectory: false }), // trailing slash also means directory
      entry('index.html', { index: 2 }),
    ])
    if (!result.ok) throw new Error('expected ok')
    expect(result.plan.files).toHaveLength(1)
  })

  it('strips a single top-level directory', () => {
    const result = planZipEntries(entries('dist/index.html', 'dist/assets/app.js'))
    if (!result.ok) throw new Error('expected ok')
    expect(result.plan.strippedPrefix).toBe('dist')
    expect(result.plan.files.map((f) => f.targetPath).sort()).toEqual([
      'assets/app.js',
      'index.html',
    ])
  })

  it('does not strip when there are multiple top-level directories', () => {
    const result = planZipEntries(entries('a/index.html', 'b/x.txt'))
    expect(result).toEqual({ ok: false, error: { code: 'missing_index_html' } })
  })

  it('does not strip when a file sits at the root', () => {
    const result = planZipEntries(entries('index.html', 'dist/app.js'))
    if (!result.ok) throw new Error('expected ok')
    expect(result.plan.strippedPrefix).toBeNull()
  })

  it('requires index.html at the (post-strip) root', () => {
    expect(planZipEntries(entries('style.css'))).toEqual({
      ok: false,
      error: { code: 'missing_index_html' },
    })
    // index.html below a non-stripped subdirectory does not count.
    expect(planZipEntries(entries('readme.txt', 'docs/index.html'))).toEqual({
      ok: false,
      error: { code: 'missing_index_html' },
    })
  })

  it('accepts index.html found via single-top-dir strip', () => {
    const result = planZipEntries(entries('site/index.html'))
    if (!result.ok) throw new Error('expected ok')
    expect(result.plan.files[0]?.targetPath).toBe('index.html')
  })

  it('propagates invalid paths', () => {
    const result = planZipEntries(entries('index.html', '../evil'))
    expect(result).toEqual({
      ok: false,
      error: { code: 'invalid_path', path: '../evil', reason: 'bad-segment' },
    })
  })

  it('rejects symlinks', () => {
    const result = planZipEntries([
      entry('index.html'),
      entry('link', { isSymlink: true, index: 1 }),
    ])
    expect(result).toEqual({ ok: false, error: { code: 'symlink', path: 'link' } })
  })

  it('rejects more than MAX_FILE_COUNT entries', () => {
    const many = Array.from({ length: MAX_FILE_COUNT + 1 }, (_, i) =>
      entry(`f${i}.txt`, { index: i, uncompressedSize: 1 }),
    )
    expect(planZipEntries(many)).toEqual({ ok: false, error: { code: 'too_many_entries' } })
  })

  it('rejects a single file above MAX_SINGLE_FILE_BYTES', () => {
    const result = planZipEntries([
      entry('big.bin', { uncompressedSize: MAX_SINGLE_FILE_BYTES + 1 }),
    ])
    expect(result).toEqual({ ok: false, error: { code: 'file_too_large', path: 'big.bin' } })
  })

  it('rejects when the declared total exceeds MAX_UNCOMPRESSED_BYTES', () => {
    const six = Array.from({ length: 6 }, (_, i) =>
      entry(`f${i}.bin`, { index: i, uncompressedSize: MAX_SINGLE_FILE_BYTES }),
    )
    expect(six.length * MAX_SINGLE_FILE_BYTES).toBeGreaterThan(MAX_UNCOMPRESSED_BYTES)
    expect(planZipEntries(six)).toEqual({ ok: false, error: { code: 'total_too_large' } })
  })

  it('duplicate paths are last-wins', () => {
    const result = planZipEntries([
      entry('index.html', { index: 0 }),
      entry('index.html', { index: 5 }),
    ])
    if (!result.ok) throw new Error('expected ok')
    expect(result.plan.files).toHaveLength(1)
    expect(result.plan.files[0]?.index).toBe(5)
  })

  it('case-only duplicates are also last-wins', () => {
    const result = planZipEntries([
      entry('index.html'),
      entry('Asset.TXT', { index: 1 }),
      entry('asset.txt', { index: 2 }),
    ])
    if (!result.ok) throw new Error('expected ok')
    const asset = result.plan.files.find((f) => f.targetPath === 'asset.txt')
    expect(asset?.index).toBe(2)
    expect(result.plan.files).toHaveLength(2)
  })

  it('rejects archives with no file entries', () => {
    expect(planZipEntries([])).toEqual({ ok: false, error: { code: 'empty_zip' } })
    expect(planZipEntries([entry('only-dir/', { isDirectory: true })])).toEqual({
      ok: false,
      error: { code: 'empty_zip' },
    })
  })

  it('drops excluded files before looking for the single top directory', () => {
    const result = planZipEntries(
      entries('site/index.html', 'site/.DS_Store', '__MACOSX/site/._index.html'),
    )
    if (!result.ok) throw new Error('expected ok')
    expect(result.plan.strippedPrefix).toBe('site')
    expect(result.plan.files.map((f) => f.targetPath)).toEqual(['index.html'])
  })

  it('still validates the path of an excluded entry', () => {
    const result = planZipEntries(entries('index.html', '__MACOSX/../../evil'))
    expect(result).toMatchObject({ ok: false, error: { code: 'invalid_path' } })
  })
})
