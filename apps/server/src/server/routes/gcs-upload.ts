import { Hono } from 'hono'
import type { AppContext, AppEnv } from '../context.js'

// Emulate-only upload proxy (§4.4): fake-gcs-server's CORS handling is
// incomplete, so the browser PUTs chunks here and the server relays them to
// the real resumable session URI. The session URI itself is never logged and
// never leaves the process. When AUTH_MODE != emulate the route answers 404
// (equivalent to not being registered, while keeping the RPC type stable).

const FORWARDED_REQUEST_HEADERS = ['content-range', 'content-type'] as const

export function createGcsUploadProxy(ctx: AppContext) {
  return new Hono<AppEnv>().put('/:siteId', async (c) => {
    if (ctx.env.AUTH_MODE !== 'emulate') return c.json({ error: 'not_found' }, 404)
    const siteId = c.req.param('siteId')
    const sessionUri = ctx.uploadSessions.get(siteId)
    if (!sessionUri) return c.json({ error: 'not_found' }, 404)

    const headers = new Headers()
    for (const name of FORWARDED_REQUEST_HEADERS) {
      const value = c.req.header(name)
      if (value) headers.set(name, value)
    }
    const body = await c.req.arrayBuffer()
    const upstream = await fetch(sessionUri, {
      method: 'PUT',
      headers,
      body,
      redirect: 'manual',
    })
    const responseHeaders = new Headers()
    const range = upstream.headers.get('range')
    if (range) responseHeaders.set('range', range)
    const text = await upstream.text()
    return new Response(text.length > 0 ? text : null, {
      status: upstream.status,
      headers: responseHeaders,
    })
  })
}
