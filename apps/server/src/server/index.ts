import { readFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GcsStorage } from '@altdrop/storage/gcs'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { createApp } from './app.js'
import { parseEnv } from './env.js'

// Server entry point: parse env, wire GCS storage, attach the SPA static
// handler behind the API/serve routes, and start the node server.

const env = parseEnv(process.env)
const app = createApp({
  env,
  storage: GcsStorage.create(env.GCS_BUCKET, env.STORAGE_EMULATOR_HOST),
})

// dist/public sits next to the compiled dist/index.js; during tsx dev it is
// ../../dist/public relative to this source file.
const here = dirname(fileURLToPath(import.meta.url))
const publicDirAbs = here.endsWith('/src/server')
  ? join(here, '..', '..', 'dist', 'public')
  : join(here, 'public')
const publicRoot = relative(process.cwd(), publicDirAbs) || '.'

const RESERVED_PREFIXES = ['/api', '/s', '/gcs-upload', '/healthz']
const isReserved = (path: string): boolean =>
  RESERVED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))

const indexHtml = await readFile(join(publicDirAbs, 'index.html'), 'utf8').catch(() => null)

app.use('*', serveStatic({ root: publicRoot }))
// SPA fallback: GET only, never for API/serve/proxy paths.
app.get('*', (c) => {
  if (isReserved(c.req.path)) return c.json({ error: 'not_found' }, 404)
  if (!indexHtml) return c.text('SPA build not found', 404)
  return c.html(indexHtml)
})

const logListening = (info: { port: number }) => {
  console.log(
    JSON.stringify({ severity: 'INFO', message: `altdrop server listening on :${info.port}` }),
  )
}

serve({ fetch: app.fetch, port: env.PORT }, logListening)
// Local / E2E only: a second port stands in for the site-serving origin so the
// Host-based split (§8) behaves exactly like production.
if (env.SITES_PORT !== undefined) {
  serve({ fetch: app.fetch, port: env.SITES_PORT }, logListening)
}
