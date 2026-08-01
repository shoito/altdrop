import { CSRF_HEADER } from '@altdrop/shared/schemas'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../context.js'

// Mutating API requests must carry the custom header (§8). Uploaded sites run
// on the serving origin, so they are cross-origin here and the preflight for
// this header never passes.

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

export const csrfGuard = (): MiddlewareHandler<AppEnv> => async (c, next) => {
  if (MUTATING_METHODS.has(c.req.method) && !c.req.header(CSRF_HEADER)) {
    return c.json({ error: 'csrf_header_required' }, 403)
  }
  await next()
}
