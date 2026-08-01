import { describe, expect, it } from 'vitest'
import {
  decodeSiteMeta,
  encodeSiteMeta,
  isExpired,
  isSiteId,
  METADATA_KEYS,
  metaObjectName,
  type SiteMeta,
  siteObjectPrefix,
  stagingObjectName,
} from '../../src/meta-keys.js'

const baseMeta: SiteMeta = {
  siteId: 'abc123def456ghi789j0',
  owner: 'alice@example.com',
  createdAt: '2026-08-01T00:00:00.000Z',
  expiresAt: '2026-08-31T00:00:00.000Z',
  title: 'my site',
  sizeBytes: 1234,
  fileCount: 5,
  state: 'active',
  schemaVersion: '1',
}

describe('encodeSiteMeta / decodeSiteMeta', () => {
  it('round-trips a plain meta', () => {
    const decoded = decodeSiteMeta(baseMeta.siteId, encodeSiteMeta(baseMeta))
    expect(decoded).toEqual(baseMeta)
  })

  it('round-trips a non-ASCII title via URI encoding', () => {
    const meta = { ...baseMeta, title: '開発プレビュー v2 (テスト)' }
    const encoded = encodeSiteMeta(meta)
    // Encoded value must be ASCII-safe for GCS metadata
    expect(encoded[METADATA_KEYS.title]).toMatch(/^[\x20-\x7e]+$/)
    expect(decodeSiteMeta(meta.siteId, encoded)).toEqual(meta)
  })

  it.each([
    METADATA_KEYS.owner,
    METADATA_KEYS.createdAt,
    METADATA_KEYS.expiresAt,
    METADATA_KEYS.state,
  ])('returns null when required key "%s" is missing', (key) => {
    const encoded = encodeSiteMeta(baseMeta)
    delete encoded[key]
    expect(decodeSiteMeta(baseMeta.siteId, encoded)).toBeNull()
  })

  it('returns null for an unknown state', () => {
    const encoded = encodeSiteMeta(baseMeta)
    encoded[METADATA_KEYS.state] = 'bogus'
    expect(decodeSiteMeta(baseMeta.siteId, encoded)).toBeNull()
  })

  it('returns null for unparseable timestamps', () => {
    const encoded = encodeSiteMeta(baseMeta)
    encoded[METADATA_KEYS.expiresAt] = 'not-a-date'
    expect(decodeSiteMeta(baseMeta.siteId, encoded)).toBeNull()
  })

  it('returns null for null/undefined input', () => {
    expect(decodeSiteMeta(baseMeta.siteId, null)).toBeNull()
    expect(decodeSiteMeta(baseMeta.siteId, undefined)).toBeNull()
  })

  it('falls back to siteId when title is absent', () => {
    const encoded = encodeSiteMeta(baseMeta)
    delete encoded[METADATA_KEYS.title]
    expect(decodeSiteMeta(baseMeta.siteId, encoded)?.title).toBe(baseMeta.siteId)
  })

  it('keeps a malformed title verbatim instead of throwing', () => {
    const encoded = encodeSiteMeta(baseMeta)
    encoded[METADATA_KEYS.title] = '%E0%A4%A' // invalid percent-encoding
    expect(decodeSiteMeta(baseMeta.siteId, encoded)?.title).toBe('%E0%A4%A')
  })
})

describe('isExpired', () => {
  const now = new Date('2026-08-15T00:00:00.000Z')
  it('is false before expiry', () => {
    expect(isExpired({ expiresAt: '2026-08-15T00:00:01.000Z' }, now)).toBe(false)
  })
  it('is true at and after expiry', () => {
    expect(isExpired({ expiresAt: '2026-08-15T00:00:00.000Z' }, now)).toBe(true)
    expect(isExpired({ expiresAt: '2026-08-01T00:00:00.000Z' }, now)).toBe(true)
  })
})

describe('isSiteId', () => {
  it.each([
    ['abc123def456ghi789j0', true],
    ['ABC123DEF456GHI789J0', false], // uppercase
    ['abc123def456ghi789j', false], // 19 chars
    ['abc123def456ghi789j01', false], // 21 chars
    ['abc123def456ghi789j-', false], // symbol
    ['../etc/passwd0000000', false],
    ['', false],
  ])('%s -> %s', (value, expected) => {
    expect(isSiteId(value)).toBe(expected)
  })
})

describe('object name helpers', () => {
  it('builds prefixed names', () => {
    expect(metaObjectName('x'.repeat(20))).toBe(`meta/${'x'.repeat(20)}`)
    expect(siteObjectPrefix('abc')).toBe('sites/abc/')
    expect(stagingObjectName('abc')).toBe('staging/abc/site.zip')
  })
})
