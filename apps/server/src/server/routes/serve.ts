import { isExpired, isSiteId, type SiteMeta, siteObjectPrefix } from '@altdrop/shared/meta-keys'
import { Hono } from 'hono'
import type { AppContext, AppEnv } from '../context.js'
import { readMeta } from '../lib/meta.js'
import { lastSegmentHasDot, resolveSitePath } from '../lib/serve-path.js'
import type { ObjectInfo } from '../lib/storage.js'

// Site serving (§3.6). Served responses are locked down with CSP sandbox
// (no allow-same-origin) so uploaded content runs with an opaque origin.

const SANDBOX_CSP = 'sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads'

async function getCachedMeta(ctx: AppContext, siteId: string): Promise<SiteMeta | null> {
  const cached = ctx.metaCache.get(siteId)
  if (cached !== undefined) return cached
  const record = await readMeta(ctx.storage, siteId)
  const value = record ? record.meta : null
  ctx.metaCache.set(siteId, value)
  return value
}

function serveHeaders(objectPath: string, info: ObjectInfo): Headers {
  const headers = new Headers()
  headers.set('Content-Type', info.contentType ?? 'application/octet-stream')
  if (info.etag) headers.set('ETag', info.etag)
  headers.set(
    'Cache-Control',
    objectPath.endsWith('.html') ? 'private, no-cache' : 'private, max-age=300',
  )
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Content-Security-Policy', SANDBOX_CSP)
  return headers
}

function expiredHtml(title: string): string {
  const escaped = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `<!doctype html><meta charset="utf-8"><title>410 Gone</title><p>このサイトは期限切れです(タイトル: ${escaped})</p>`
}

export function createServeRoutes(ctx: AppContext) {
  return new Hono<AppEnv>()
    .get('/:siteId', (c) => {
      const siteId = c.req.param('siteId')
      if (!isSiteId(siteId)) return c.text('Not Found', 404)
      return c.redirect(`/s/${siteId}/`, 308)
    })
    .get('/:siteId/*', async (c) => {
      const siteId = c.req.param('siteId')
      if (!isSiteId(siteId)) return c.text('Not Found', 404)

      const meta = await getCachedMeta(ctx, siteId)
      if (meta?.state !== 'active') return c.text('Not Found', 404)
      if (isExpired(meta, ctx.now())) return c.html(expiredHtml(meta.title), 410)

      const rawRest = c.req.path.slice(`/s/${siteId}/`.length)
      const resolved = resolveSitePath(rawRest)
      if (!resolved.ok) return c.text('Bad Request', 400)

      const prefix = siteObjectPrefix(siteId)
      const found = await ctx.storage.readStream(`${prefix}${resolved.objectPath}`)
      if (!found) {
        // Extensionless path: assume a directory and redirect to {path}/.
        if (!lastSegmentHasDot(resolved.objectPath)) {
          return c.redirect(`${c.req.path}/`, 308)
        }
        const fallback = await ctx.storage.readStream(`${prefix}404.html`)
        if (fallback) {
          return new Response(fallback.stream, {
            status: 404,
            headers: serveHeaders('404.html', fallback.info),
          })
        }
        return c.text('Not Found', 404)
      }

      const headers = serveHeaders(resolved.objectPath, found.info)
      if (found.info.etag && c.req.header('if-none-match') === found.info.etag) {
        await found.stream.cancel()
        return new Response(null, { status: 304, headers })
      }
      return new Response(found.stream, { status: 200, headers })
    })
}
