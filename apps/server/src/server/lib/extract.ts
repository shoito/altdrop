import { MAX_UNCOMPRESSED_BYTES } from '@altdrop/shared/limits'
import { siteObjectPrefix } from '@altdrop/shared/meta-keys'
import type { StoragePort } from '@altdrop/storage/port'
import { lookup } from 'mrmime'
import pLimit from 'p-limit'
import yauzl from 'yauzl'
import { planZipEntries, type RawZipEntry, type ZipPlanError } from './zip-plan.js'

// Zip extraction pipeline (§4.3). yauzl reads the central directory with
// random access; the whole plan is validated BEFORE any GCS upload starts.

export class ExtractError extends Error {
  constructor(
    readonly status: 400 | 413,
    readonly code: string,
  ) {
    super(code)
    this.name = 'ExtractError'
  }
}

export interface ExtractResult {
  fileCount: number
  totalBytes: number
  /** Uploaded object names (sites/{siteId}/...). */
  objectNames: string[]
}

const S_IFMT = 0xf000
const S_IFLNK = 0xa000

function isSymlinkEntry(entry: yauzl.Entry): boolean {
  const mode = entry.externalFileAttributes >>> 16
  return (mode & S_IFMT) === S_IFLNK
}

function openZip(zipPath: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, autoClose: false }, (err, zipfile) => {
      if (err) reject(err)
      else resolve(zipfile)
    })
  })
}

function readAllEntries(zipfile: yauzl.ZipFile): Promise<yauzl.Entry[]> {
  return new Promise((resolve, reject) => {
    const entries: yauzl.Entry[] = []
    zipfile.on('entry', (entry: yauzl.Entry) => {
      entries.push(entry)
      zipfile.readEntry()
    })
    zipfile.on('end', () => resolve(entries))
    zipfile.on('error', reject)
    zipfile.readEntry()
  })
}

/**
 * Inflate one entry into a buffer, counting actual bytes. Aborts as soon as
 * the actual size exceeds the declared uncompressedSize (zip bomb defense).
 */
function inflateEntry(zipfile: yauzl.ZipFile, entry: yauzl.Entry): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (err, stream) => {
      if (err) return reject(err)
      const chunks: Buffer[] = []
      let bytes = 0
      stream.on('data', (chunk: Buffer) => {
        bytes += chunk.length
        if (bytes > entry.uncompressedSize) {
          stream.destroy()
          reject(new ExtractError(400, 'size_mismatch'))
          return
        }
        chunks.push(chunk)
      })
      stream.on('end', () => resolve(Buffer.concat(chunks)))
      stream.on('error', reject)
    })
  })
}

export interface ExtractOptions {
  zipPath: string
  storage: StoragePort
  siteId: string
  concurrency?: number
}

function planErrorCode(error: ZipPlanError): string {
  return error.code
}

/**
 * Validate the archive and upload all planned files to sites/{siteId}/.
 * Throws ExtractError(400, ...) on any validation failure — before any upload
 * for plan-level violations (zip slip, limits, missing index.html).
 */
export async function extractZipToStorage(opts: ExtractOptions): Promise<ExtractResult> {
  let zipfile: yauzl.ZipFile
  let entries: yauzl.Entry[]
  try {
    zipfile = await openZip(opts.zipPath)
  } catch {
    throw new ExtractError(400, 'zip_invalid')
  }
  try {
    try {
      entries = await readAllEntries(zipfile)
    } catch {
      throw new ExtractError(400, 'zip_invalid')
    }

    const raw: RawZipEntry[] = entries.map((entry, index) => ({
      path: entry.fileName,
      uncompressedSize: entry.uncompressedSize,
      isDirectory: entry.fileName.endsWith('/'),
      isSymlink: isSymlinkEntry(entry),
      index,
    }))
    const result = planZipEntries(raw)
    if (!result.ok) throw new ExtractError(400, planErrorCode(result.error))
    const plan = result.plan

    const limit = pLimit(opts.concurrency ?? 8)
    const prefix = siteObjectPrefix(opts.siteId)
    let totalBytes = 0
    const objectNames: string[] = []

    await Promise.all(
      plan.files.map((file) =>
        limit(async () => {
          const entry = entries[file.index]
          if (!entry) throw new ExtractError(400, 'zip_invalid')
          let data: Uint8Array
          try {
            data = await inflateEntry(zipfile, entry)
          } catch (err) {
            if (err instanceof ExtractError) throw err
            throw new ExtractError(400, 'zip_invalid')
          }
          totalBytes += data.length
          if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
            throw new ExtractError(400, 'total_too_large')
          }
          const objectName = `${prefix}${file.targetPath}`
          await opts.storage.save(objectName, data, {
            contentType: lookup(file.targetPath) ?? 'application/octet-stream',
          })
          objectNames.push(objectName)
        }),
      ),
    )

    return { fileCount: plan.files.length, totalBytes, objectNames }
  } finally {
    zipfile.close()
  }
}
