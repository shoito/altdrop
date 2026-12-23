import { Readable } from 'node:stream'
import { type Bucket, type GetFilesOptions, Storage } from '@google-cloud/storage'
import pLimit from 'p-limit'
import {
  type ByteRange,
  type ObjectInfo,
  ObjectNotFoundError,
  PreconditionFailedError,
  type ResumableSessionOptions,
  type SaveOptions,
  type StoragePort,
} from './port.js'

// Real GCS implementation of StoragePort. Listing paginates explicitly so a
// large bucket never materializes one giant page.

const PAGE_SIZE = 1000
const DELETE_CONCURRENCY = 16

interface GcsErrorLike {
  code?: number | string
}

function statusOf(err: unknown): number | undefined {
  const code = (err as GcsErrorLike)?.code
  return typeof code === 'number' ? code : undefined
}

// biome-ignore lint/suspicious/noExplicitAny: GCS metadata values are loosely typed upstream
type GcsMetadata = Record<string, any>

function toObjectInfo(name: string, md: GcsMetadata): ObjectInfo {
  const custom: Record<string, string> = {}
  if (md.metadata && typeof md.metadata === 'object') {
    for (const [k, v] of Object.entries(md.metadata as Record<string, unknown>)) {
      if (typeof v === 'string') custom[k] = v
    }
  }
  return {
    name,
    size: Number(md.size ?? 0),
    contentType: typeof md.contentType === 'string' ? md.contentType : undefined,
    etag: typeof md.etag === 'string' ? md.etag : undefined,
    metadata: custom,
    generation: Number(md.generation ?? 0),
    metageneration: Number(md.metageneration ?? 0),
  }
}

export class GcsStorage implements StoragePort {
  constructor(private readonly bucket: Bucket) {}

  static create(bucketName: string, emulatorHost?: string): GcsStorage {
    // @google-cloud/storage v7 uses STORAGE_EMULATOR_HOST verbatim as the JSON
    // API base URL (it never appends the /storage/v1 suffix fake-gcs-server
    // serves), so route the emulator host through apiEndpoint instead and keep
    // the raw env var away from the client.
    let storage: Storage
    if (emulatorHost) {
      delete process.env.STORAGE_EMULATOR_HOST
      storage = new Storage({ apiEndpoint: emulatorHost, projectId: 'local-project' })
    } else {
      storage = new Storage()
    }
    return new GcsStorage(storage.bucket(bucketName))
  }

  async getInfo(name: string): Promise<ObjectInfo | null> {
    try {
      const [md] = await this.bucket.file(name).getMetadata()
      return toObjectInfo(name, md as GcsMetadata)
    } catch (err) {
      if (statusOf(err) === 404) return null
      throw err
    }
  }

  async readStream(
    name: string,
  ): Promise<{ info: ObjectInfo; stream: ReadableStream<Uint8Array> } | null> {
    const info = await this.getInfo(name)
    if (!info) return null
    return { info, stream: this.openStream(info) }
  }

  openStream(info: ObjectInfo, range?: ByteRange): ReadableStream<Uint8Array> {
    const nodeStream = this.bucket
      .file(info.name, info.generation > 0 ? { generation: info.generation } : {})
      .createReadStream(range)
    return Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>
  }

  async save(name: string, data: Uint8Array, opts?: SaveOptions): Promise<void> {
    try {
      // Wrap instead of copying: extraction holds up to 512 MiB of these at once.
      const body = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
      await this.bucket.file(name).save(body, {
        resumable: false,
        contentType: opts?.contentType,
        metadata: opts?.metadata ? { metadata: opts.metadata } : undefined,
        preconditionOpts:
          opts?.ifGenerationMatch !== undefined
            ? { ifGenerationMatch: opts.ifGenerationMatch }
            : undefined,
      })
    } catch (err) {
      if (statusOf(err) === 412) throw new PreconditionFailedError()
      throw err
    }
  }

  async list(prefix: string): Promise<ObjectInfo[]> {
    const out: ObjectInfo[] = []
    let query: GetFilesOptions | null = { prefix, autoPaginate: false, maxResults: PAGE_SIZE }
    while (query) {
      const [files, nextQuery] = (await this.bucket.getFiles(query)) as unknown as [
        { name: string; metadata: GcsMetadata }[],
        GetFilesOptions | null,
        unknown,
      ]
      for (const f of files) out.push(toObjectInfo(f.name, f.metadata))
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

  async deletePrefix(prefix: string): Promise<void> {
    const objects = await this.list(prefix)
    const limit = pLimit(DELETE_CONCURRENCY)
    await Promise.all(
      objects.map((o) => limit(() => this.delete(o.name, { ignoreNotFound: true }))),
    )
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

  async createResumableSession(name: string, opts: ResumableSessionOptions): Promise<string> {
    const [uri] = await this.bucket.file(name).createResumableUpload({
      origin: opts.origin,
      metadata: {
        contentLength: opts.contentLength,
        contentType: opts.contentType,
      },
    })
    return uri
  }
}
