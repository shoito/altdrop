import type { StoragePort } from '@altdrop/storage/port'
import type { JWTVerifyGetKey } from 'jose'
import type { Env } from './env.js'
import type { MetaCache } from './lib/meta-cache.js'
import type { Semaphore } from './lib/semaphore.js'

/** Hono generics: request-scoped variables set by middleware. */
export type AppEnv = {
  Variables: {
    userEmail: string
  }
}

/** Dependencies shared by all routes (built once per createApp call). */
export interface AppContext {
  env: Env
  storage: StoragePort
  metaCache: MetaCache
  /**
   * siteId -> real resumable session URI (emulate-mode upload proxy).
   * Bounded on insert; abandoned uploads would otherwise never be removed.
   */
  uploadSessions: Map<string, string>
  /** Limits concurrent zip extractions (503 when exhausted). */
  extractSemaphore: Semaphore
  /** Injectable JWKS for IAP verification (tests use createLocalJWKSet). */
  jwks?: JWTVerifyGetKey
  now: () => Date
}
