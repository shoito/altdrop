import { describe, expect, it } from 'vitest'
import {
  MAX_ENTRY_PATH_BYTES,
  MAX_FILE_COUNT,
  MAX_SINGLE_FILE_BYTES,
  MAX_UNCOMPRESSED_BYTES,
  MAX_ZIP_BYTES,
} from './limits.js'
import { createSiteSchema, extendSchema, listQuerySchema, redeploySchema } from './schemas.js'

describe('createSiteSchema', () => {
  it('accepts a minimal payload', () => {
    expect(createSiteSchema.parse({ zipBytes: 1 })).toEqual({ zipBytes: 1 })
  })
  it('accepts a title', () => {
    expect(createSiteSchema.parse({ title: 'demo', zipBytes: 10 }).title).toBe('demo')
  })
  it.each([
    [{ zipBytes: 0 }],
    [{ zipBytes: -1 }],
    [{ zipBytes: 1.5 }],
    [{ zipBytes: '10' }],
    [{}],
    [{ title: '', zipBytes: 1 }],
    [{ title: 'x'.repeat(201), zipBytes: 1 }],
  ])('rejects %j', (input) => {
    expect(createSiteSchema.safeParse(input).success).toBe(false)
  })
})

describe('redeploySchema', () => {
  it('accepts positive integers', () => {
    expect(redeploySchema.parse({ zipBytes: 42 }).zipBytes).toBe(42)
  })
  it('rejects zero', () => {
    expect(redeploySchema.safeParse({ zipBytes: 0 }).success).toBe(false)
  })
})

describe('extendSchema', () => {
  it('accepts 1..90', () => {
    expect(extendSchema.parse({ extendDays: 1 }).extendDays).toBe(1)
    expect(extendSchema.parse({ extendDays: 90 }).extendDays).toBe(90)
  })
  it.each([[0], [91], [30.5]])('rejects %d', (extendDays) => {
    expect(extendSchema.safeParse({ extendDays }).success).toBe(false)
  })
})

describe('listQuerySchema', () => {
  it('defaults scope to mine', () => {
    expect(listQuerySchema.parse({}).scope).toBe('mine')
  })
  it('accepts all', () => {
    expect(listQuerySchema.parse({ scope: 'all' }).scope).toBe('all')
  })
  it('rejects unknown scopes', () => {
    expect(listQuerySchema.safeParse({ scope: 'everyone' }).success).toBe(false)
  })
})

describe('limits consistency', () => {
  it('keeps limit relationships sane', () => {
    expect(MAX_ZIP_BYTES).toBe(100 * 1024 * 1024)
    expect(MAX_SINGLE_FILE_BYTES).toBeLessThanOrEqual(MAX_UNCOMPRESSED_BYTES)
    expect(MAX_ZIP_BYTES).toBeLessThanOrEqual(MAX_UNCOMPRESSED_BYTES)
    expect(MAX_FILE_COUNT).toBe(5000)
    expect(MAX_ENTRY_PATH_BYTES).toBeLessThan(1024)
  })
})
