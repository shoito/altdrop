import { DEV_USER_HEADER } from '@altdrop/shared/schemas'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { beforeAll, describe, expect, it } from 'vitest'
import { parseEnv } from '../../src/server/env.js'
import { emulateEnv, makeApp, OWNER } from '../helpers/app.js'

// Real ES256 JWT verification path using a locally generated key pair
// injected via createLocalJWKSet (§3.2 / §11).

const AUDIENCE = '/projects/123/locations/asia-northeast1/services/altdrop'
const ISSUER = 'https://cloud.google.com/iap'

let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey']
let jwks: ReturnType<typeof createLocalJWKSet>

beforeAll(async () => {
  const pair = await generateKeyPair('ES256')
  privateKey = pair.privateKey
  const jwk = await exportJWK(pair.publicKey)
  jwks = createLocalJWKSet({ keys: [{ ...jwk, alg: 'ES256', kid: 'test-key' }] })
})

async function sign(opts: { email?: string; audience?: string; issuer?: string } = {}) {
  return new SignJWT({ email: opts.email ?? 'iap-user@example.com' })
    .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
    .setIssuer(opts.issuer ?? ISSUER)
    .setAudience(opts.audience ?? AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey)
}

function iapApp() {
  const env = parseEnv({
    GCS_BUCKET: 'altdrop-test-sites',
    PUBLIC_ORIGIN: 'http://localhost:8787',
    SITES_ORIGIN: 'http://localhost:8788',
    AUTH_MODE: 'iap',
    IAP_AUDIENCE: AUDIENCE,
  })
  return makeApp({ env, jwks }).app
}

describe('iapAuth (AUTH_MODE=iap)', () => {
  it('accepts a valid ES256 JWT and exposes the email', async () => {
    const app = iapApp()
    const res = await app.request('/api/me', {
      headers: { 'x-goog-iap-jwt-assertion': await sign() },
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ email: 'iap-user@example.com', isAdmin: false })
  })

  it('returns 401 without a token', async () => {
    const app = iapApp()
    const res = await app.request('/api/me')
    expect(res.status).toBe(401)
  })

  it('returns 401 for a wrong audience', async () => {
    const app = iapApp()
    const res = await app.request('/api/me', {
      headers: { 'x-goog-iap-jwt-assertion': await sign({ audience: '/projects/999/other' }) },
    })
    expect(res.status).toBe(401)
  })

  it('returns 401 for a wrong issuer', async () => {
    const app = iapApp()
    const res = await app.request('/api/me', {
      headers: { 'x-goog-iap-jwt-assertion': await sign({ issuer: 'https://evil.example.com' }) },
    })
    expect(res.status).toBe(401)
  })

  it('returns 401 when the payload has no email', async () => {
    const app = iapApp()
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey)
    const res = await app.request('/api/me', {
      headers: { 'x-goog-iap-jwt-assertion': token },
    })
    expect(res.status).toBe(401)
  })

  it('never registers the upload proxy outside emulate mode', async () => {
    const app = iapApp()
    const res = await app.request('/gcs-upload/aaaaaaaaaaaaaaaaaaaa', {
      method: 'PUT',
      headers: { 'x-goog-iap-jwt-assertion': await sign() },
      body: 'x',
    })
    expect(res.status).toBe(404)
  })

  it('/healthz stays reachable without auth', async () => {
    const app = iapApp()
    const res = await app.request('/healthz')
    expect(res.status).toBe(200)
  })
})

describe('iapAuth (AUTH_MODE=emulate)', () => {
  it('uses x-dev-user when present, DEV_USER_EMAIL otherwise', async () => {
    const { app } = makeApp({ env: emulateEnv() })
    const asHeader = await app.request('/api/me', {
      headers: { [DEV_USER_HEADER]: 'carol@example.com' },
    })
    expect(((await asHeader.json()) as { email: string }).email).toBe('carol@example.com')

    const fallback = await app.request('/api/me')
    expect(((await fallback.json()) as { email: string }).email).toBe(OWNER)
  })
})
