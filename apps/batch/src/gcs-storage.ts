import { type Bucket, type GetFilesOptions, Storage } from '@google-cloud/storage'
import {
  type BatchStorage,
  ObjectNotFoundError,
  PreconditionFailedError,
  type StorageObject,
} from './storage.js'

// Real GCS implementation of BatchStorage. Listing paginates explicitly so a
// large bucket never materializes one giant page.

const PAGE_SIZE = 1000

interface GcsErrorLike {
  code?: number | string
}

function statusOf(err: unknown): number | undefined {
  const code = (err as GcsErrorLike)?.code
  return typeof code === 'number' ? code : undefined
}

// biome-ignore lint/suspicious/noExplicitAny: GCS metadata values are loosely typed upstream
type GcsMetadata = Record<string, any>

function toStorageObject(name: string, md: GcsMetadata): StorageObject {
  const custom: Record<string, string> = {}
  if (md.metadata && typeof md.metadata === 'object') {
    for (const [k, v] of Object.entries(md.metadata as Record<string, unknown>)) {
      if (typeof v === 'string') custom[k] = v
    }
  }
  return {
    name,
    size: Number(md.size ?? 0),
    metadata: custom,
    metageneration: Number(md.metageneration ?? 0),
  }
}

export class GcsBatchStorage implements BatchStorage {
  constructor(private readonly bucket: Bucket) {}

  static create(bucketName: string, emulatorHost?: string): GcsBatchStorage {
    // @google-cloud/storage v7 uses STORAGE_EMULATOR_HOST verbatim as the JSON
    // API base URL (it never appends the /storage/v1 suffix fake-gcs-server
    // serves), so route the emulator host through apiEndpoint instead and keep
    // the raw env var away from the client. Same workaround as apps/server.
    let storage: Storage
    if (emulatorHost) {
      delete process.env.STORAGE_EMULATOR_HOST
      storage = new Storage({ apiEndpoint: emulatorHost, projectId: 'local-project' })
    } else {
      storage = new Storage()
    }
    return new GcsBatchStorage(storage.bucket(bucketName))
  }

  async list(prefix: string): Promise<StorageObject[]> {
    const out: StorageObject[] = []
    let query: GetFilesOptions | null = { prefix, autoPaginate: false, maxResults: PAGE_SIZE }
    while (query) {
      const [files, nextQuery] = (await this.bucket.getFiles(query)) as unknown as [
        { name: string; metadata: GcsMetadata }[],
        GetFilesOptions | null,
        unknown,
      ]
      for (const f of files) out.push(toStorageObject(f.name, f.metadata))
      query = nextQuery
    }
    return out
  }

  async listPrefixes(prefix: string, delimiter: string): Promise<string[]> {
    const out = new Set<string>()
    let query: GetFilesOptions | null = {
      prefix,
      delimiter,
      autoPaginate: false,
      maxResults: PAGE_SIZE,
    }
    while (query) {
      const [, nextQuery, apiResponse] = (await this.bucket.getFiles(query)) as unknown as [
        unknown[],
        GetFilesOptions | null,
        { prefixes?: string[] } | undefined,
      ]
      for (const p of apiResponse?.prefixes ?? []) out.add(p)
      query = nextQuery
    }
    return [...out].sort()
  }

  async setMetadata(
    name: string,
    metadata: Record<string, string>,
    opts?: { ifMetagenerationMatch?: number },
  ): Promise<void> {
    try {
      await this.bucket
        .file(name)
        .setMetadata(
          { metadata },
          opts?.ifMetagenerationMatch !== undefined
            ? { ifMetagenerationMatch: opts.ifMetagenerationMatch }
            : {},
        )
    } catch (err) {
      const status = statusOf(err)
      if (status === 412) throw new PreconditionFailedError()
      if (status === 404) throw new ObjectNotFoundError(name)
      throw err
    }
  }

  async delete(name: string, opts?: { ignoreNotFound?: boolean }): Promise<void> {
    try {
      await this.bucket.file(name).delete()
    } catch (err) {
      if (statusOf(err) === 404) {
        if (opts?.ignoreNotFound) return
        throw new ObjectNotFoundError(name)
      }
      throw err
    }
  }
}
