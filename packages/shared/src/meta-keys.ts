// GCS layout and custom-metadata key definitions — the single source of truth.
// Metadata lives on the zero-byte marker object `meta/{siteId}` as custom metadata.
// Keys are kebab-case. See docs/design/application.md §5.

export const SITES_PREFIX = 'sites/'
export const META_PREFIX = 'meta/'
export const STAGING_PREFIX = 'staging/'

export const SCHEMA_VERSION = '1'

export const METADATA_KEYS = {
  owner: 'owner',
  createdAt: 'created-at',
  expiresAt: 'expires-at',
  title: 'title',
  sizeBytes: 'size-bytes',
  fileCount: 'file-count',
  state: 'state',
  schemaVersion: 'schema-version',
} as const

export const SITE_STATES = ['uploading', 'active', 'deleting'] as const
export type SiteState = (typeof SITE_STATES)[number]

export const SITE_ID_LENGTH = 20
export const SITE_ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'
export const SITE_ID_PATTERN = /^[a-z0-9]{20}$/

export function isSiteId(value: string): boolean {
  return SITE_ID_PATTERN.test(value)
}

export function metaObjectName(siteId: string): string {
  return `${META_PREFIX}${siteId}`
}

export function siteObjectPrefix(siteId: string): string {
  return `${SITES_PREFIX}${siteId}/`
}

export function stagingObjectName(siteId: string): string {
  return `${STAGING_PREFIX}${siteId}/site.zip`
}

export interface SiteMeta {
  siteId: string
  /** IAP-verified email of the uploader. */
  owner: string
  /** RFC 3339 timestamp. */
  createdAt: string
  /** RFC 3339 timestamp. Site is served only while expiresAt > now. */
  expiresAt: string
  /** Human-readable title (decoded). */
  title: string
  /** Total extracted size in bytes. 0 while uploading. */
  sizeBytes: number
  fileCount: number
  state: SiteState
  schemaVersion: string
}

/**
 * Encode SiteMeta into GCS custom metadata. The title is URI-encoded to keep
 * values ASCII-safe (GCS metadata must be valid HTTP header values).
 */
export function encodeSiteMeta(meta: SiteMeta): Record<string, string> {
  return {
    [METADATA_KEYS.owner]: meta.owner,
    [METADATA_KEYS.createdAt]: meta.createdAt,
    [METADATA_KEYS.expiresAt]: meta.expiresAt,
    [METADATA_KEYS.title]: encodeURIComponent(meta.title),
    [METADATA_KEYS.sizeBytes]: String(meta.sizeBytes),
    [METADATA_KEYS.fileCount]: String(meta.fileCount),
    [METADATA_KEYS.state]: meta.state,
    [METADATA_KEYS.schemaVersion]: meta.schemaVersion,
  }
}

/**
 * Decode GCS custom metadata into SiteMeta. Returns null when required keys
 * are missing or malformed (treat such markers as corrupt; batch may GC them).
 */
export function decodeSiteMeta(
  siteId: string,
  raw: Record<string, string | undefined> | undefined | null,
): SiteMeta | null {
  if (!raw) return null
  const owner = raw[METADATA_KEYS.owner]
  const createdAt = raw[METADATA_KEYS.createdAt]
  const expiresAt = raw[METADATA_KEYS.expiresAt]
  const state = raw[METADATA_KEYS.state]
  if (!owner || !createdAt || !expiresAt || !state) return null
  if (!(SITE_STATES as readonly string[]).includes(state)) return null
  if (Number.isNaN(Date.parse(createdAt)) || Number.isNaN(Date.parse(expiresAt))) return null

  const sizeBytes = Number(raw[METADATA_KEYS.sizeBytes] ?? '0')
  const fileCount = Number(raw[METADATA_KEYS.fileCount] ?? '0')
  if (!Number.isFinite(sizeBytes) || !Number.isFinite(fileCount)) return null

  let title = siteId
  const rawTitle = raw[METADATA_KEYS.title]
  if (rawTitle) {
    try {
      title = decodeURIComponent(rawTitle)
    } catch {
      title = rawTitle
    }
  }

  return {
    siteId,
    owner,
    createdAt,
    expiresAt,
    title,
    sizeBytes,
    fileCount,
    state: state as SiteState,
    schemaVersion: raw[METADATA_KEYS.schemaVersion] ?? SCHEMA_VERSION,
  }
}

export function isExpired(meta: Pick<SiteMeta, 'expiresAt'>, now: Date = new Date()): boolean {
  return Date.parse(meta.expiresAt) <= now.getTime()
}
