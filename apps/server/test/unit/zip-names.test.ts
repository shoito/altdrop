import { describe, expect, it } from 'vitest'
import { decodeEntryName, isExcludedPath } from '../../src/shared/zip-names.js'

const utf8 = new TextEncoder()
// "表紙.png" in Shift_JIS; the second byte of 表 is 0x5C, i.e. a backslash.
const SJIS_COVER = new Uint8Array([0x95, 0x5c, 0x8e, 0x86, 0x2e, 0x70, 0x6e, 0x67])

describe('decodeEntryName', () => {
  it('decodes UTF-8 with or without the flag (Finder omits it)', () => {
    expect(decodeEntryName(utf8.encode('画像/表紙.png'), true)).toBe('画像/表紙.png')
    expect(decodeEntryName(utf8.encode('画像/表紙.png'), false)).toBe('画像/表紙.png')
  })

  it('falls back to Shift_JIS, whose trail bytes are not path separators', () => {
    expect(decodeEntryName(SJIS_COVER, false)).toBe('表紙.png')
  })

  it('turns backslash separators into slashes', () => {
    expect(decodeEntryName(utf8.encode('assets\\app.js'), false)).toBe('assets/app.js')
  })
})

describe('isExcludedPath', () => {
  it.each([
    '__MACOSX/site/._index.html',
    'site/.DS_Store',
    'Thumbs.db',
    'a/desktop.ini',
    'a/._b.css',
    '.git/config',
    'site/.env',
    '.env.production',
  ])('excludes %s', (path) => expect(isExcludedPath(path)).toBe(true))

  it.each([
    'index.html',
    '.well-known/security.txt',
    '.nojekyll',
    '_next/app.js',
    'env.js',
    '.environment',
    'docs/.gitignore',
  ])('keeps %s', (path) => expect(isExcludedPath(path)).toBe(false))
})
