import {
  type ByteRange,
  type ObjectInfo,
  ObjectNotFoundError,
  PreconditionFailedError,
  type ResumableSessionOptions,
  type SaveOptions,
  type StoragePort,
} from './port.js'

// In-memory StoragePort reproducing GCS generation/metageneration
// preconditions (§11) so unit tests can exercise optimistic locking, plus
// hooks to inject concurrency conflicts and transient failures.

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
  /** Chronological log of mutating operations, e.g. "delete:meta/abc". */
  readonly ops: string[] = []
  /** setMetadata on these names fails once with PreconditionFailedError (412). */
  readonly preconditionFailOnce = new Set<string>()
  /** delete on these names always throws (simulates a transient GCS error). */
  readonly failDeletes = new Set<string>()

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

  /** Seed an object without going through save() (test setup shorthand). */
  put(name: string, opts: { size?: number; metadata?: Record<string, string> } = {}): void {
    this.generationCounter += 1
    this.objects.set(name, {
      data: new Uint8Array(opts.size ?? 0),
      metadata: { ...(opts.metadata ?? {}) },
      generation: this.generationCounter,
      metageneration: 1,
    })
  }

  has(name: string): boolean {
    return this.objects.has(name)
  }

  names(prefix = ''): string[] {
    return [...this.objects.keys()].filter((n) => n.startsWith(prefix)).sort()
  }

  async getInfo(name: string): Promise<ObjectInfo | null> {
    const obj = this.objects.get(name)
    return obj ? this.info(name, obj) : null
  }

  /** Test helper: read an object's bytes (not part of StoragePort). */
  async read(name: string): Promise<Uint8Array | null> {
    const obj = this.objects.get(name)
    return obj ? obj.data.slice() : null
  }

  async readStream(
    name: string,
  ): Promise<{ info: ObjectInfo; stream: ReadableStream<Uint8Array> } | null> {
    const info = await this.getInfo(name)
    return info ? { info, stream: this.openStream(info) } : null
  }

  openStream(info: ObjectInfo, range?: ByteRange): ReadableStream<Uint8Array> {
    const obj = this.objects.get(info.name)
    if (obj?.generation !== info.generation) throw new ObjectNotFoundError(info.name)
    const data = range ? obj.data.slice(range.start, range.end + 1) : obj.data.slice()
    return new Blob([data]).stream() as ReadableStream<Uint8Array>
  }

  async save(name: string, data: Uint8Array, opts?: SaveOptions): Promise<void> {
    this.ops.push(`save:${name}`)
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

  async listPrefixes(prefix: string, delimiter: string): Promise<string[]> {
    const out = new Set<string>()
    for (const name of this.objects.keys()) {
      if (!name.startsWith(prefix)) continue
      const rest = name.slice(prefix.length)
      const idx = rest.indexOf(delimiter)
      if (idx >= 0) out.add(prefix + rest.slice(0, idx + 1))
    }
    return [...out].sort()
  }

  async delete(name: string, opts?: { ignoreNotFound?: boolean }): Promise<void> {
    this.ops.push(`delete:${name}`)
    if (this.failDeletes.has(name)) throw new Error(`injected delete failure: ${name}`)
    if (!this.objects.delete(name) && !opts?.ignoreNotFound) {
      throw new ObjectNotFoundError(name)
    }
  }

  async deletePrefix(prefix: string): Promise<void> {
    for (const name of [...this.objects.keys()]) {
      if (name.startsWith(prefix)) await this.delete(name, { ignoreNotFound: true })
    }
  }

  async setMetadata(
    name: string,
    metadata: Record<string, string>,
    opts?: { ifMetagenerationMatch?: number },
  ): Promise<void> {
    this.ops.push(`setMetadata:${name}`)
    if (this.preconditionFailOnce.delete(name)) throw new PreconditionFailedError()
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
