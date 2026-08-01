import { describe, expect, it } from 'vitest'
import { parseEnv } from '../../src/env.js'

describe('parseEnv', () => {
  it('parses the minimal valid environment', () => {
    expect(parseEnv({ GCS_BUCKET: 'altdrop-dev-sites' })).toEqual({
      GCS_BUCKET: 'altdrop-dev-sites',
    })
  })

  it('keeps STORAGE_EMULATOR_HOST when set', () => {
    const env = parseEnv({
      GCS_BUCKET: 'altdrop-dev-sites',
      STORAGE_EMULATOR_HOST: 'http://localhost:4443',
    })
    expect(env.STORAGE_EMULATOR_HOST).toBe('http://localhost:4443')
  })

  it('ignores unrelated variables', () => {
    expect(parseEnv({ GCS_BUCKET: 'b', PATH: '/usr/bin' })).toEqual({ GCS_BUCKET: 'b' })
  })

  it('throws when GCS_BUCKET is missing', () => {
    expect(() => parseEnv({})).toThrow()
  })

  it('throws when GCS_BUCKET is empty', () => {
    expect(() => parseEnv({ GCS_BUCKET: '' })).toThrow()
  })
})
