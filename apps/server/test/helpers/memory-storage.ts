import {
  type ObjectInfo,
  ObjectNotFoundError,
  PreconditionFailedError,
  type ResumableSessionOptions,
  type SaveOptions,
  type StoragePort,
} from '../../src/server/lib/storage.js'

// In-memory StoragePort reproducing GCS generation/metageneration
// preconditions (§11) so handler tests can exercise optimistic locking.

interface StoredObject {
  data: Uint8Array
  contentType?: string
  metadata: Record<string, string>
  generation: number
  metageneration: number
}

export class MemoryStorage implements StoragePort {
  readonly objects = new Map<string, StoredObject>()
  private generationCounter = 0
  readonly sessions: { name: string; opts: ResumableSessionOptions }[] = []

  private info(name: string, obj: StoredObject): ObjectInfo {
    return {
      name,
      size: obj.data.byteLength,
      contentType: obj.contentType,
      etag: `"g${obj.generation}m${obj.metageneration}"`,
      metadata: { ...obj.metadata },
      generation: obj.generation,
      metageneration: obj.metageneration,
    }
  }

  async getInfo(name: string): Promise<ObjectInfo | null> {
    const obj = this.objects.get(name)
    return obj ? this.info(name, obj) : null
  }

  async read(name: string): Promise<Uint8Array | null> {
    const obj = this.objects.get(name)
    return obj ? obj.data.slice() : null
  }

  async readStream(
    name: string,
  ): Promise<{ info: ObjectInfo; stream: ReadableStream<Uint8Array> } | null> {
    const obj = this.objects.get(name)
    if (!obj) return null
    return {
      info: this.info(name, obj),
      stream: new Blob([obj.data.slice()]).stream() as ReadableStream<Uint8Array>,
    }
  }

  async save(name: string, data: Uint8Array, opts?: SaveOptions): Promise<void> {
    const existing = this.objects.get(name)
    if (opts?.ifGenerationMatch !== undefined) {
      const currentGeneration = existing?.generation ?? 0
      if (currentGeneration !== opts.ifGenerationMatch) throw new PreconditionFailedError()
    }
    this.generationCounter += 1
    this.objects.set(name, {
      data: data.slice(),
      contentType: opts?.contentType,
      metadata: { ...(opts?.metadata ?? {}) },
      generation: this.generationCounter,
      metageneration: 1,
    })
  }

  async list(prefix: string): Promise<ObjectInfo[]> {
    return [...this.objects.entries()]
      .filter(([name]) => name.startsWith(prefix))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, obj]) => this.info(name, obj))
  }

  async delete(name: string, opts?: { ignoreNotFound?: boolean }): Promise<void> {
    if (!this.objects.delete(name) && !opts?.ignoreNotFound) {
      throw new ObjectNotFoundError(name)
    }
  }

  async deletePrefix(prefix: string): Promise<void> {
    for (const name of [...this.objects.keys()]) {
      if (name.startsWith(prefix)) this.objects.delete(name)
    }
  }

  async setMetadata(
    name: string,
    metadata: Record<string, string>,
    opts?: { ifMetagenerationMatch?: number },
  ): Promise<void> {
    const obj = this.objects.get(name)
    if (!obj) throw new ObjectNotFoundError(name)
    if (
      opts?.ifMetagenerationMatch !== undefined &&
      obj.metageneration !== opts.ifMetagenerationMatch
    ) {
      throw new PreconditionFailedError()
    }
    // GCS setMetadata merges custom metadata per key.
    obj.metadata = { ...obj.metadata, ...metadata }
    obj.metageneration += 1
  }

  async createResumableSession(name: string, opts: ResumableSessionOptions): Promise<string> {
    this.sessions.push({ name, opts })
    return `memory://resumable/${name}`
  }
}
