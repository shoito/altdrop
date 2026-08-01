import { SCHEMA_VERSION, type SiteMeta, siteObjectPrefix } from '@altdrop/shared/meta-keys'
import { CSRF_HEADER, DEV_USER_HEADER } from '@altdrop/shared/schemas'
import { MemoryStorage } from '@altdrop/storage/memory'
import { type Zippable, type ZippableFile, zipSync } from 'fflate'
import { type CreateAppOptions, createApp } from '../../src/server/app.js'
import { type Env, parseEnv } from '../../src/server/env.js'
import { createMeta } from '../../src/server/lib/meta.js'
import { Semaphore } from '../../src/server/lib/semaphore.js'

export const OWNER = 'alice@example.com'
export const OTHER = 'bob@example.com'
export const ADMIN = 'admin@example.com'

export const NOW = new Date('2026-08-01T00:00:00.000Z')
export const DAY = 24 * 60 * 60 * 1000

export const PUBLIC_ORIGIN = 'http://localhost:8787'
export const SITES_ORIGIN = 'http://localhost:8788'

/** Host header that routes a request to the site-serving origin (§8). */
export const sitesHostHeader = (): Record<string, string> => ({ host: new URL(SITES_ORIGIN).host })

/** Headers for a request served by the site-serving origin (§8). */
export const asSiteUser = (email = OWNER): Record<string, string> => ({
  ...asUser(email, false),
  ...sitesHostHeader(),
})

export function emulateEnv(overrides: Record<string, string> = {}): Env {
  return parseEnv({
    GCS_BUCKET: 'altdrop-test-sites',
    AUTH_MODE: 'emulate',
    DEV_USER_EMAIL: OWNER,
    ADMIN_EMAILS: ADMIN,
    PUBLIC_ORIGIN,
    SITES_ORIGIN,
    ...overrides,
  })
}

export interface TestApp {
  app: ReturnType<typeof createApp>
  storage: MemoryStorage
  env: Env
}

export function makeApp(overrides: Partial<CreateAppOptions> = {}): TestApp {
  const storage = (overrides.storage as MemoryStorage | undefined) ?? new MemoryStorage()
  const env = overrides.env ?? emulateEnv()
  const options: CreateAppOptions = {
    now: () => NOW,
    extractSemaphore: new Semaphore(2),
    ...overrides,
    env,
    storage,
  }
  const app = createApp(options)
  return { app, storage, env }
}

/** Headers for an emulated user; mutating requests also need the CSRF header. */
export function asUser(email: string, withCsrf = true): Record<string, string> {
  const headers: Record<string, string> = { [DEV_USER_HEADER]: email }
  if (withCsrf) headers[CSRF_HEADER] = '1'
  return headers
}

export function jsonHeaders(email: string): Record<string, string> {
  return { ...asUser(email), 'content-type': 'application/json' }
}

/** Deterministic 20-char lowercase alnum siteId from a short seed. */
export function sid(seed: string): string {
  const base = seed.toLowerCase().replace(/[^a-z0-9]/g, '')
  return `${base}0123456789abcdefghij`.slice(0, 20)
}

const encoder = new TextEncoder()

/** Build a zip in memory. Keys ending with '/' become directory entries. */
export function makeZipBuffer(
  files: Record<string, string | Uint8Array>,
  attrs: Record<string, { attrs?: number; os?: number }> = {},
): Uint8Array {
  const input: Zippable = {}
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? encoder.encode(content) : content
    const extra = attrs[name]
    input[name] = extra ? ([data, extra] as ZippableFile) : data
  }
  return zipSync(input)
}

export async function seedSite(
  storage: MemoryStorage,
  partial: Partial<SiteMeta> & { siteId: string },
  files: Record<string, string> = {},
): Promise<SiteMeta> {
  const meta: SiteMeta = {
    owner: OWNER,
    createdAt: NOW.toISOString(),
    expiresAt: new Date(NOW.getTime() + 30 * DAY).toISOString(),
    title: partial.siteId,
    sizeBytes: 0,
    fileCount: 0,
    state: 'active',
    schemaVersion: SCHEMA_VERSION,
    ...partial,
  }
  await createMeta(storage, meta)
  for (const [path, content] of Object.entries(files)) {
    await storage.save(`${siteObjectPrefix(meta.siteId)}${path}`, encoder.encode(content), {
      contentType: path.endsWith('.html') ? 'text/html' : 'application/octet-stream',
    })
  }
  return meta
}
