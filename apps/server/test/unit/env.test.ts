import { describe, expect, it } from 'vitest'
import { isAdmin, parseEnv } from '../../src/server/env.js'

const base = {
  GCS_BUCKET: 'altdrop-test-sites',
  PUBLIC_ORIGIN: 'http://localhost:8787',
  SITES_ORIGIN: 'http://localhost:8788',
}

describe('parseEnv', () => {
  it('defaults to fail-closed IAP mode (requires IAP_AUDIENCE)', () => {
    expect(() => parseEnv(base)).toThrow(/IAP_AUDIENCE/)
    const env = parseEnv({ ...base, IAP_AUDIENCE: '/projects/1/x' })
    expect(env.AUTH_MODE).toBe('iap')
    expect(env.PORT).toBe(8787)
  })

  it('rejects AUTH_MODE=emulate in production at parse time', () => {
    expect(() => parseEnv({ ...base, AUTH_MODE: 'emulate', NODE_ENV: 'production' })).toThrow(
      /emulate/,
    )
  })

  it('allows emulate outside production', () => {
    const env = parseEnv({ ...base, AUTH_MODE: 'emulate' })
    expect(env.AUTH_MODE).toBe('emulate')
  })

  it('rejects SITES_PORT in production (local/E2E only)', () => {
    expect(() =>
      parseEnv({
        ...base,
        IAP_AUDIENCE: '/projects/1/x',
        SITES_PORT: '8788',
        NODE_ENV: 'production',
      }),
    ).toThrow(/SITES_PORT/)
  })

  it('allows SITES_PORT outside production', () => {
    expect(parseEnv({ ...base, AUTH_MODE: 'emulate', SITES_PORT: '8788' }).SITES_PORT).toBe(8788)
  })

  it('parses ADMIN_EMAILS into a normalized list', () => {
    const env = parseEnv({
      ...base,
      AUTH_MODE: 'emulate',
      ADMIN_EMAILS: ' Admin@Example.com , second@example.com ,',
    })
    expect(env.adminEmails).toEqual(['admin@example.com', 'second@example.com'])
    expect(isAdmin(env, 'ADMIN@example.com')).toBe(true)
    expect(isAdmin(env, 'nobody@example.com')).toBe(false)
  })

  it('rejects a missing bucket', () => {
    expect(() =>
      parseEnv({ PUBLIC_ORIGIN: 'x', SITES_ORIGIN: 'http://x', AUTH_MODE: 'emulate' }),
    ).toThrow()
  })

  it('derives the site-serving host and normalizes SITES_ORIGIN', () => {
    const env = parseEnv({
      ...base,
      AUTH_MODE: 'emulate',
      SITES_ORIGIN: 'https://altdrop-sites.example.com/',
      SITES_PORT: '8788',
    })
    expect(env.SITES_ORIGIN).toBe('https://altdrop-sites.example.com')
    expect(env.sitesHost).toBe('altdrop-sites.example.com')
    expect(env.SITES_PORT).toBe(8788)
  })

  it('rejects a missing or non-absolute SITES_ORIGIN', () => {
    expect(() => parseEnv({ ...base, AUTH_MODE: 'emulate', SITES_ORIGIN: undefined })).toThrow()
    expect(() =>
      parseEnv({ ...base, AUTH_MODE: 'emulate', SITES_ORIGIN: 'altdrop-sites.example.com' }),
    ).toThrow(/SITES_ORIGIN/)
  })
})
