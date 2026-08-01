// Minimal storage abstraction for the cleanup batch. Mirrors the StoragePort
// design of apps/server (see application.md §11) but is intentionally reduced
// to the operations the batch needs; the two apps must not import each other.

export class PreconditionFailedError extends Error {
  constructor(message = 'precondition failed') {
    super(message)
    this.name = 'PreconditionFailedError'
  }
}

export class ObjectNotFoundError extends Error {
  constructor(readonly objectName: string) {
    super(`object not found: ${objectName}`)
    this.name = 'ObjectNotFoundError'
  }
}

export interface StorageObject {
  name: string
  size: number
  /** Custom metadata (GCS `metadata.metadata`). */
  metadata: Record<string, string>
  metageneration: number
}

export interface BatchStorage {
  /** List all objects under a prefix (implementations paginate internally). */
  list(prefix: string): Promise<StorageObject[]>
  /** List sub-prefixes directly under a prefix (GCS delimiter listing). */
  listPrefixes(prefix: string, delimiter: string): Promise<string[]>
  /** Merge custom metadata. Throws PreconditionFailedError on metageneration mismatch. */
  setMetadata(
    name: string,
    metadata: Record<string, string>,
    opts?: { ifMetagenerationMatch?: number },
  ): Promise<void>
  delete(name: string, opts?: { ignoreNotFound?: boolean }): Promise<void>
}
