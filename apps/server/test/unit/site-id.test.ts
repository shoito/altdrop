import { isSiteId } from '@altdrop/shared/meta-keys'
import { describe, expect, it } from 'vitest'
import { newSiteId } from '../../src/server/lib/site-id.js'

describe('newSiteId', () => {
  it('generates ids matching the shared pattern', () => {
    for (let i = 0; i < 100; i += 1) {
      expect(isSiteId(newSiteId())).toBe(true)
    }
  })

  it('generates distinct ids', () => {
    const ids = new Set(Array.from({ length: 100 }, () => newSiteId()))
    expect(ids.size).toBe(100)
  })
})
