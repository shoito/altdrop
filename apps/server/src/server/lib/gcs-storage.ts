import { Readable } from 'node:stream'
import { type Bucket, Storage } from '@google-cloud/storage'
import pLimit from 'p-limit'
import type { Env } from '../env.js'
import {
  type ObjectInfo,
  ObjectNotFoundError,
  PreconditionFailedError,
  type ResumableSessionOptions,
  type SaveOptions,
  type StoragePort,
} from './storage.js'

// Real GCS implementation of StoragePort. STORAGE_EMULATOR_HOST is picked up
// automatically by @google-cloud/storage.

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

  static fromEnv(env: Env): GcsStorage {
    // @google-cloud/storage v7 uses STORAGE_EMULATOR_HOST verbatim as the JSON
    // API base URL (it never appends the /storage/v1 suffix fake-gcs-server
    // serves), so route the emulator host through apiEndpoint instead and keep
    // the raw env var away from the client.
    let storage: Storage
    if (env.STORAGE_EMULATOR_HOST) {
      delete process.env.STORAGE_EMULATOR_HOST
      storage = new Storage({
        apiEndpoint: env.STORAGE_EMULATOR_HOST,
        projectId: 'local-project',
      })
    } else {
      storage = new Storage()
    }
    return new GcsStorage(storage.bucket(env.GCS_BUCKET))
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

  async read(name: string): Promise<Uint8Array | null> {
    try {
      const [buf] = await this.bucket.file(name).download()
      return buf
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
    const nodeStream = this.bucket.file(name).createReadStream()
    return { info, stream: Readable.toWeb(nodeStream) as ReadableStream<Uint8Array> }
  }

  async save(name: string, data: Uint8Array, opts?: SaveOptions): Promise<void> {
    try {
      await this.bucket.file(name).save(Buffer.from(data), {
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
    const [files] = await this.bucket.getFiles({ prefix })
    return files.map((f) => toObjectInfo(f.name, f.metadata as GcsMetadata))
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
    const limit = pLimit(16)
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
