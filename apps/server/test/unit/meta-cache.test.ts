import type { SiteMeta } from '@altdrop/shared/meta-keys'
import { describe, expect, it } from 'vitest'
import { MetaCache } from '../../src/server/lib/meta-cache.js'

const meta = { siteId: 'x'.repeat(20), state: 'active' } as SiteMeta

describe('MetaCache', () => {
  it('returns undefined on miss, cached value on hit (including null)', () => {
    let clock = 0
    const cache = new MetaCache(60_000, () => clock)
    expect(cache.get('a')).toBeUndefined()
    cache.set('a', meta)
    cache.set('b', null)
    expect(cache.get('a')).toBe(meta)
    expect(cache.get('b')).toBeNull()
    clock = 59_999
    expect(cache.get('a')).toBe(meta)
  })

  it('expires entries after the TTL', () => {
    let clock = 0
    const cache = new MetaCache(60_000, () => clock)
    cache.set('a', meta)
    clock = 60_000
    expect(cache.get('a')).toBeUndefined()
  })

  it('evicts the oldest entry once the size cap is exceeded', () => {
    const cache = new MetaCache(60_000, () => 0)
    for (let i = 0; i < 1000; i += 1) cache.set(`s${i}`, meta)
    expect(cache.get('s0')).toBe(meta)
    cache.set('overflow', meta)
    expect(cache.get('s0')).toBeUndefined()
    expect(cache.get('s1')).toBe(meta)
    expect(cache.get('overflow')).toBe(meta)
  })

  it('invalidate removes an entry immediately', () => {
    const cache = new MetaCache(60_000, () => 0)
    cache.set('a', meta)
    cache.invalidate('a')
    expect(cache.get('a')).toBeUndefined()
  })
})
