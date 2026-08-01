import {
  decodeSiteMeta,
  encodeSiteMeta,
  metaObjectName,
  type SiteMeta,
} from '@altdrop/shared/meta-keys'
import type { SiteSummary } from '@altdrop/shared/schemas'
import type { StoragePort } from '@altdrop/storage/port'

// meta/{siteId} is a zero-byte marker object; custom metadata is the source of truth.

export interface MetaRecord {
  meta: SiteMeta
  metageneration: number
}

export async function readMeta(storage: StoragePort, siteId: string): Promise<MetaRecord | null> {
  const info = await storage.getInfo(metaObjectName(siteId))
  if (!info) return null
  const meta = decodeSiteMeta(siteId, info.metadata)
  if (!meta) return null
  return { meta, metageneration: info.metageneration }
}

/** Create a new marker; fails with PreconditionFailedError when it exists. */
export async function createMeta(storage: StoragePort, meta: SiteMeta): Promise<void> {
  await storage.save(metaObjectName(meta.siteId), new Uint8Array(0), {
    metadata: encodeSiteMeta(meta),
    ifGenerationMatch: 0,
  })
}

/** Update the marker metadata with optimistic locking (412 -> PreconditionFailedError). */
export async function updateMeta(
  storage: StoragePort,
  meta: SiteMeta,
  ifMetagenerationMatch: number,
): Promise<void> {
  await storage.setMetadata(metaObjectName(meta.siteId), encodeSiteMeta(meta), {
    ifMetagenerationMatch,
  })
}

/** `sitesOrigin` is env.SITES_ORIGIN: summaries expose the absolute site URL (§8). */
export function toSummary(meta: SiteMeta, sitesOrigin: string): SiteSummary {
  return {
    siteId: meta.siteId,
    url: `${sitesOrigin}/s/${meta.siteId}/`,
    title: meta.title,
    owner: meta.owner,
    createdAt: meta.createdAt,
    expiresAt: meta.expiresAt,
    sizeBytes: meta.sizeBytes,
    fileCount: meta.fileCount,
    state: meta.state,
  }
}
