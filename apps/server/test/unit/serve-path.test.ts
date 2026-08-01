import { describe, expect, it } from 'vitest'
import { lastSegmentHasDot, resolveSitePath } from '../../src/server/lib/serve-path.js'

describe('resolveSitePath', () => {
  it.each([
    ['', 'index.html'],
    ['sub/', 'sub/index.html'],
    ['index.html', 'index.html'],
    ['assets/app.js', 'assets/app.js'],
    ['%E6%97%A5%E6%9C%AC%E8%AA%9E.html', '日本語.html'],
  ])('resolves %j -> %j', (raw, expected) => {
    expect(resolveSitePath(raw)).toEqual({ ok: true, objectPath: expected })
  })

  it.each([
    ['../secret'],
    ['a/../../x'],
    ['%2e%2e/secret'], // encoded ..
    ['a%5Cb'], // backslash
    ['a%00b'], // NUL
    ['%zz'], // broken percent-encoding
  ])('rejects %j', (raw) => {
    expect(resolveSitePath(raw)).toEqual({ ok: false })
  })
})

describe('lastSegmentHasDot', () => {
  it.each([
    ['index.html', true],
    ['assets/app.js', true],
    ['sub', false],
    ['a/b', false],
    ['a.b/c', false],
  ])('%j -> %s', (path, expected) => {
    expect(lastSegmentHasDot(path)).toBe(expected)
  })
})
