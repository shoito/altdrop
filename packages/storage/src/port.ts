// StoragePort: thin abstraction over GCS operations shared by apps/server and
// apps/batch, so unit tests can run against an in-memory implementation that
// reproduces generation/metageneration preconditions.
// See docs/design/application.md §11.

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

export interface ObjectInfo {
  name: string
  size: number
  contentType?: string
  etag?: string
  /** Custom metadata (GCS `metadata.metadata`). */
  metadata?: Record<string, string>
  generation: number
  metageneration: number
}

export interface SaveOptions {
  contentType?: string
  metadata?: Record<string, string>
  /** 0 = only succeed when the object does not exist yet. */
  ifGenerationMatch?: number
}

export interface ResumableSessionOptions {
  origin: string
  contentLength: number
  contentType?: string
}

/** Inclusive byte offsets, as in an HTTP Range request. */
export interface ByteRange {
  start: number
  end: number
}

export interface StoragePort {
  getInfo(name: string): Promise<ObjectInfo | null>
  readStream(name: string): Promise<{ info: ObjectInfo; stream: ReadableStream<Uint8Array> } | null>
  /**
   * Stream the exact generation described by `info`, optionally a byte range of
   * it. Pinning the generation keeps the body consistent with headers already
   * derived from `info` when a redeploy overwrites the object in between.
   */
  openStream(info: ObjectInfo, range?: ByteRange): ReadableStream<Uint8Array>
  save(name: string, data: Uint8Array, opts?: SaveOptions): Promise<void>
  /** List all objects under a prefix (implementations paginate internally). */
  list(prefix: string): Promise<ObjectInfo[]>
  /** List sub-prefixes directly under a prefix (GCS delimiter listing). */
  listPrefixes(prefix: string, delimiter: string): Promise<string[]>
  delete(name: string, opts?: { ignoreNotFound?: boolean }): Promise<void>
  deletePrefix(prefix: string): Promise<void>
  /** Merge custom metadata. Throws PreconditionFailedError on metageneration mismatch. */
  setMetadata(
    name: string,
    metadata: Record<string, string>,
    opts?: { ifMetagenerationMatch?: number },
  ): Promise<void>
  createResumableSession(name: string, opts: ResumableSessionOptions): Promise<string>
}
