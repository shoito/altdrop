import {
  type BatchStorage,
  ObjectNotFoundError,
  PreconditionFailedError,
  type StorageObject,
} from '../../src/storage.js'

// In-memory BatchStorage reproducing GCS metageneration preconditions (§11)
// plus hooks to inject concurrency conflicts and failures.

interface MemoryObject {
  size: number
  metadata: Record<string, string>
  metageneration: number
}

export class MemoryStorage implements BatchStorage {
  readonly objects = new Map<string, MemoryObject>()
  /** Chronological log of mutating operations, e.g. "delete:meta/abc". */
  readonly ops: string[] = []
  /** setMetadata on these names fails once with PreconditionFailedError (412). */
  readonly preconditionFailOnce = new Set<string>()
  /** delete on these names always throws (simulates a transient GCS error). */
  readonly failDeletes = new Set<string>()

  put(name: string, opts: { size?: number; metadata?: Record<string, string> } = {}): void {
    this.objects.set(name, {
      size: opts.size ?? 0,
      metadata: { ...(opts.metadata ?? {}) },
      metageneration: 1,
    })
  }

  has(name: string): boolean {
    return this.objects.has(name)
  }

  names(prefix = ''): string[] {
    return [...this.objects.keys()].filter((n) => n.startsWith(prefix)).sort()
  }

  async list(prefix: string): Promise<StorageObject[]> {
    return [...this.objects.entries()]
      .filter(([name]) => name.startsWith(prefix))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, obj]) => ({
        name,
        size: obj.size,
        metadata: { ...obj.metadata },
        metageneration: obj.metageneration,
      }))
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

  async delete(name: string, opts?: { ignoreNotFound?: boolean }): Promise<void> {
    this.ops.push(`delete:${name}`)
    if (this.failDeletes.has(name)) throw new Error(`injected delete failure: ${name}`)
    if (!this.objects.delete(name) && !opts?.ignoreNotFound) {
      throw new ObjectNotFoundError(name)
    }
  }
}
