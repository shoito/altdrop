import { DEV_USER_HEADER } from '@altdrop/shared/schemas'
import type { MiddlewareHandler } from 'hono'
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose'
import type { AppEnv } from '../context.js'
import type { Env } from '../env.js'

// IAP JWT verification (§3.2). Authorization decisions use ONLY the verified
// JWT payload; x-goog-authenticated-user-email is never trusted.

const IAP_JWKS_URL = 'https://www.gstatic.com/iap/verify/public_key-jwk'
const IAP_ISSUER = 'https://cloud.google.com/iap'
const IAP_JWT_HEADER = 'x-goog-iap-jwt-assertion'

export interface IapAuthOptions {
  env: Env
  /** Injectable for tests (createLocalJWKSet). Defaults to the Google IAP JWKS. */
  jwks?: JWTVerifyGetKey
}

export const iapAuth = (opts: IapAuthOptions): MiddlewareHandler<AppEnv> => {
  let jwks = opts.jwks
  return async (c, next) => {
    if (opts.env.AUTH_MODE === 'emulate') {
      c.set('userEmail', c.req.header(DEV_USER_HEADER) ?? opts.env.DEV_USER_EMAIL)
      return next()
    }
    const token = c.req.header(IAP_JWT_HEADER)
    if (!token) return c.json({ error: 'unauthenticated' }, 401)
    jwks ??= createRemoteJWKSet(new URL(IAP_JWKS_URL))
    let email: unknown
    try {
      const { payload } = await jwtVerify(token, jwks, {
        issuer: IAP_ISSUER,
        audience: opts.env.IAP_AUDIENCE,
        algorithms: ['ES256'],
      })
      email = payload.email
    } catch {
      return c.json({ error: 'unauthenticated' }, 401)
    }
    if (typeof email !== 'string' || email.length === 0) {
      return c.json({ error: 'unauthenticated' }, 401)
    }
    c.set('userEmail', email)
    await next()
  }
}
