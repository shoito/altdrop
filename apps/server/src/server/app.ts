import { PreconditionFailedError, type StoragePort } from '@altdrop/storage/port'
import type { MiddlewareHandler } from 'hono'
import { Hono } from 'hono'
import type { JWTVerifyGetKey } from 'jose'
import type { AppContext, AppEnv } from './context.js'
import type { Env } from './env.js'
import { ApiError } from './lib/errors.js'
import { MetaCache } from './lib/meta-cache.js'
import { Semaphore } from './lib/semaphore.js'
import { iapAuth } from './middleware/iap.js'
import { createGcsUploadProxy } from './routes/gcs-upload.js'
import { createServeRoutes } from './routes/serve.js'
import { createSitesRoutes } from './routes/sites.js'

// App composition (§3.1). Routes are chained so the RPC client can infer
// AppType. The SPA static handler is attached separately in index.ts.

export interface CreateAppOptions {
  env: Env
  storage: StoragePort
  /** Injectable JWKS for IAP verification (tests). */
  jwks?: JWTVerifyGetKey
  /** Injectable clock (tests). */
  now?: () => Date
  /** Extraction concurrency limit; overflow returns 503. */
  extractSemaphore?: Semaphore
  metaCacheTtlMs?: number
}

const isSitePath = (path: string): boolean => path === '/s' || path.startsWith('/s/')

/** Dashboard/API responses refuse framing; /s/* and /gcs-upload/* are exempt. */
const clickjackingHeaders = (): MiddlewareHandler<AppEnv> => async (c, next) => {
  await next()
  const path = c.req.path
  if (isSitePath(path) || path.startsWith('/gcs-upload')) return
  c.res.headers.set('X-Frame-Options', 'DENY')
  c.res.headers.set('Content-Security-Policy', "frame-ancestors 'none'")
}

/**
 * Origin split by Host header (§8). The site-serving origin exposes /s/* only;
 * the dashboard origin sends /s/* on to the serving origin with a 308.
 */
const originRouting =
  (env: Env): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    const sitePath = isSitePath(c.req.path)
    if (c.req.header('host') === env.sitesHost) {
      if (!sitePath) return c.json({ error: 'not_found' }, 404)
      return next()
    }
    if (sitePath) {
      // Preserve the query string without parsing the whole URL: '?' cannot
      // appear in the scheme, host, or path.
      const q = c.req.url.indexOf('?')
      const search = q === -1 ? '' : c.req.url.slice(q)
      return c.redirect(`${env.SITES_ORIGIN}${c.req.path}${search}`, 308)
    }
    return next()
  }

export function createApp(options: CreateAppOptions) {
  const ctx: AppContext = {
    env: options.env,
    storage: options.storage,
    metaCache: new MetaCache(options.metaCacheTtlMs),
    uploadSessions: new Map(),
    extractSemaphore: options.extractSemaphore ?? new Semaphore(2),
    jwks: options.jwks,
    now: options.now ?? (() => new Date()),
  }

  const app = new Hono<AppEnv>()
    // Cloud Run startup/liveness probe. Registered before clickjackingHeaders,
    // originRouting and iapAuth so it answers on both origins without auth.
    .get('/healthz', (c) => c.json({ ok: true }))
    // Nothing here is ever meant to be indexed. Registered alongside /healthz so
    // both origins answer it even if a crawler ever reaches us past IAP.
    .get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'))
    .use('*', clickjackingHeaders())
    .use('*', originRouting(ctx.env))
    .use('*', iapAuth({ env: ctx.env, jwks: ctx.jwks }))
    .route('/s', createServeRoutes(ctx))
    .route('/gcs-upload', createGcsUploadProxy(ctx))
    .route('/api', createSitesRoutes(ctx))
    .onError((err, c) => {
      if (err instanceof ApiError) {
        if (err.retryAfterSeconds !== undefined) {
          c.header('Retry-After', String(err.retryAfterSeconds))
        }
        return c.json({ error: err.code }, err.status)
      }
      if (err instanceof PreconditionFailedError) {
        return c.json({ error: 'conflict' }, 409)
      }
      console.error(err)
      return c.json({ error: 'internal' }, 500)
    })

  return app
}

export type AppType = ReturnType<typeof createApp>
