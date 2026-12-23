import { DAY_MS } from '@altdrop/shared/limits'
import { describe, expect, it } from 'vitest'
import {
  computeExtendedExpiry,
  initialExpiresAt,
  redeployedExpiry,
} from '../../src/server/lib/expiry.js'

const NOW = new Date('2026-08-01T00:00:00.000Z')

describe('initialExpiresAt', () => {
  it('is now + 30 days', () => {
    expect(initialExpiresAt(NOW)).toBe('2026-08-31T00:00:00.000Z')
  })
})

describe('redeployedExpiry', () => {
  it.each([
    ['nearly expired', 3, 30],
    ['already expired', -1, 30],
    ['extended beyond the default', 75, 75],
  ])('%s: %i days left -> %i', (_name, left, expected) => {
    const at = (days: number) => new Date(NOW.getTime() + days * DAY_MS).toISOString()
    expect(redeployedExpiry(at(left), NOW)).toBe(at(expected))
  })
})

describe('computeExtendedExpiry', () => {
  it('adds days to the current expiry', () => {
    const current = new Date(NOW.getTime() + 10 * DAY_MS).toISOString()
    expect(computeExtendedExpiry(current, 30, NOW)).toBe(
      new Date(NOW.getTime() + 40 * DAY_MS).toISOString(),
    )
  })

  it('caps at now + 90 days', () => {
    const current = new Date(NOW.getTime() + 80 * DAY_MS).toISOString()
    expect(computeExtendedExpiry(current, 30, NOW)).toBe(
      new Date(NOW.getTime() + 90 * DAY_MS).toISOString(),
    )
  })

  it('caps exactly at the boundary', () => {
    const current = new Date(NOW.getTime() + 60 * DAY_MS).toISOString()
    expect(computeExtendedExpiry(current, 30, NOW)).toBe(
      new Date(NOW.getTime() + 90 * DAY_MS).toISOString(),
    )
  })
})
