import { isExpired, isSiteId, type SiteMeta, siteObjectPrefix } from '@altdrop/shared/meta-keys'
import type { ObjectInfo } from '@altdrop/storage/port'
import { type Context, Hono, type MiddlewareHandler } from 'hono'
import { compress } from 'hono/compress'
import type { AppContext, AppEnv } from '../context.js'
import { readMeta } from '../lib/meta.js'
import { etagMatches, lastSegmentHasDot, parseRange, resolveSitePath } from '../lib/serve-path.js'

// Site serving (§3.6). Isolation comes from the dedicated serving origin
// (§8), so no CSP is attached to these responses.

async function getCachedMeta(ctx: AppContext, siteId: string): Promise<SiteMeta | null> {
  const cached = ctx.metaCache.get(siteId)
  if (cached !== undefined) return cached
  const record = await readMeta(ctx.storage, siteId)
  const value = record ? record.meta : null
  ctx.metaCache.set(siteId, value)
  return value
}

/** GCS reports the ETag bare; the header field requires it quoted. */
const quoteEtag = (etag: string): string => (/^(W\/)?"/.test(etag) ? etag : `"${etag}"`)

function serveHeaders(info: ObjectInfo): Headers {
  const headers = new Headers()
  headers.set('Content-Type', info.contentType ?? 'application/octet-stream')
  headers.set('Content-Length', String(info.size))
  headers.set('Accept-Ranges', 'bytes')
  if (info.etag) headers.set('ETag', quoteEtag(info.etag))
  headers.set(
    'Cache-Control',
    info.name.endsWith('.html') ? 'private, no-cache' : 'private, max-age=300',
  )
  headers.set('Vary', 'Accept-Encoding')
  headers.set('X-Content-Type-Options', 'nosniff')
  return headers
}

/** Send an object, honouring conditional and range requests (media seeking). */
function sendObject(c: Context<AppEnv>, ctx: AppContext, info: ObjectInfo): Response {
  const headers = serveHeaders(info)
  const etag = headers.get('etag')
  if (etag && etagMatches(c.req.header('if-none-match'), etag)) {
    headers.delete('Content-Length')
    return new Response(null, { status: 304, headers })
  }

  // If-Range: a stale validator means the client's partial copy is outdated.
  const ifRange = c.req.header('if-range')
  const range = ifRange && ifRange !== etag ? null : parseRange(c.req.header('range'), info.size)
  if (range === 'unsatisfiable') {
    headers.set('Content-Range', `bytes */${info.size}`)
    headers.set('Content-Length', '0')
    return new Response(null, { status: 416, headers })
  }
  if (range) {
    headers.set('Content-Range', `bytes ${range.start}-${range.end}/${info.size}`)
    headers.set('Content-Length', String(range.end - range.start + 1))
  }
  // HEAD must not open a storage stream that nobody will read.
  const body = c.req.method === 'HEAD' ? null : ctx.storage.openStream(info, range ?? undefined)
  return new Response(body, { status: range ? 206 : 200, headers })
}

function expiredHtml(title: string): string {
  const escaped = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `<!doctype html><meta charset="utf-8"><title>410 Gone</title><p>このサイトは期限切れです(タイトル: ${escaped})</p>`
}

/** Hosted sites must never end up in a search index. */
const noIndex = (): MiddlewareHandler<AppEnv> => async (c, next) => {
  await next()
  c.res.headers.set('X-Robots-Tag', 'noindex, nofollow')
}

export function createServeRoutes(ctx: AppContext) {
  return (
    new Hono<AppEnv>()
      .use('*', noIndex())
      // Cloud Run does not compress responses; skips media, HEAD and 206 itself.
      .use('*', compress())
      .get('/:siteId', (c) => {
        const siteId = c.req.param('siteId')
        if (!isSiteId(siteId)) return c.text('Not Found', 404)
        return c.redirect(`/s/${siteId}/${new URL(c.req.url).search}`, 308)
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
        const { objectPath } = resolved
        const found = await ctx.storage.getInfo(`${prefix}${objectPath}`)
        if (found) return sendObject(c, ctx, found)

        // Extensionless path: a clean URL (/about -> about.html), else a directory.
        if (!lastSegmentHasDot(objectPath)) {
          const page = await ctx.storage.getInfo(`${prefix}${objectPath}.html`)
          if (page) return sendObject(c, ctx, page)
          const { pathname, search } = new URL(c.req.url)
          return c.redirect(`${pathname}/${search}`, 308)
        }

        const fallback = await ctx.storage.getInfo(`${prefix}404.html`)
        if (!fallback) return c.text('Not Found', 404)
        return new Response(ctx.storage.openStream(fallback), {
          status: 404,
          headers: serveHeaders(fallback),
        })
      })
  )
}
