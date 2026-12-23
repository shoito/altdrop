import { isAscii, isUtf8 } from 'node:buffer'
import { crc32 } from 'node:zlib'
import { siteObjectPrefix } from '@altdrop/shared/meta-keys'
import type { StoragePort } from '@altdrop/storage/port'
import { lookup } from 'mrmime'
import pLimit from 'p-limit'
import yauzl from 'yauzl'
import { decodeEntryName } from '../../shared/zip-names.js'
import { planZipEntries, type RawZipEntry } from '../../shared/zip-plan.js'
import { ApiError } from './errors.js'

// Zip extraction pipeline (§4.3). yauzl reads the central directory with
// random access; the plan AND every entry's bytes are validated BEFORE any GCS
// upload starts, so a damaged archive can never half-overwrite a live site.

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
    // Names stay raw: yauzl assumes CP437 where macOS writes UTF-8 and Japanese
    // Windows writes Shift_JIS (see zip-names.ts).
    const options = { lazyEntries: true, autoClose: false, decodeStrings: false }
    yauzl.open(zipPath, options, (err, zipfile) => {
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

const UTF8_NAME_FLAG = 0x800
const UNICODE_PATH_FIELD = 0x7075

function entryName(entry: yauzl.Entry): string {
  // decodeStrings: false leaves a Buffer here; @types/yauzl does not model it.
  const raw = entry.fileName as unknown as Buffer
  // Info-ZIP Unicode Path: version, CRC of the raw name, then the UTF-8 name.
  const field = entry.extraFields.find((f) => f.id === UNICODE_PATH_FIELD)?.data
  if (field && field.length > 5 && field[0] === 1 && field.readUInt32LE(1) === crc32(raw)) {
    return decodeEntryName(field.subarray(5), true)
  }
  return decodeEntryName(raw, (entry.generalPurposeBitFlag & UTF8_NAME_FLAG) !== 0)
}

/**
 * Inflate one entry, counting actual bytes. Aborts as soon as the actual size
 * exceeds the declared uncompressedSize (zip bomb defense) and rejects when the
 * contents do not match the recorded CRC-32.
 */
function inflateEntry(
  zipfile: yauzl.ZipFile,
  entry: yauzl.Entry,
  onChunk: (chunk: Buffer, offset: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (err, stream) => {
      if (err) return reject(err)
      let bytes = 0
      let checksum = 0
      stream.on('data', (chunk: Buffer) => {
        if (bytes + chunk.length > entry.uncompressedSize) {
          stream.destroy()
          reject(new ApiError(400, 'size_mismatch'))
          return
        }
        onChunk(chunk, bytes)
        checksum = crc32(chunk, checksum)
        bytes += chunk.length
      })
      stream.on('end', () => {
        if (bytes === entry.uncompressedSize && checksum === entry.crc32) resolve()
        else reject(new ApiError(400, 'zip_invalid'))
      })
      stream.on('error', reject)
    })
  })
}

/** Inflate into one exactly-sized buffer (no concat copy at 100 MiB per file). */
async function readEntry(zipfile: yauzl.ZipFile, entry: yauzl.Entry): Promise<Buffer> {
  const data = Buffer.alloc(entry.uncompressedSize)
  await inflateEntry(zipfile, entry, (chunk, offset) => chunk.copy(data, offset))
  return data
}

const TEXT_TYPE = /^(?:text\/|application\/(?:javascript|xml)$|image\/svg\+xml$)/

/**
 * Content type by extension. Text that is provably UTF-8 says so, otherwise
 * browsers guess and Japanese .txt files come out garbled. Pure ASCII is left
 * alone: ISO-2022-JP and UTF-16 can look like it.
 */
export function contentTypeOf(path: string, data: Uint8Array): string {
  const type = lookup(path) ?? 'application/octet-stream'
  return TEXT_TYPE.test(type) && isUtf8(data) && !isAscii(data) ? `${type}; charset=utf-8` : type
}

export interface ExtractOptions {
  zipPath: string
  storage: StoragePort
  siteId: string
  concurrency?: number
}

/**
 * Validate the archive and upload all planned files to sites/{siteId}/.
 * Throws ApiError(400, ...) on any validation failure — always before the first
 * upload. Any later error is a storage failure.
 */
export async function extractZipToStorage(opts: ExtractOptions): Promise<ExtractResult> {
  let zipfile: yauzl.ZipFile
  let entries: yauzl.Entry[]
  try {
    zipfile = await openZip(opts.zipPath)
  } catch {
    throw new ApiError(400, 'zip_invalid')
  }
  try {
    try {
      entries = await readAllEntries(zipfile)
    } catch {
      throw new ApiError(400, 'zip_invalid')
    }

    const raw: RawZipEntry[] = entries.map((entry, index) => {
      const path = entryName(entry)
      return {
        path,
        uncompressedSize: entry.uncompressedSize,
        isDirectory: path.endsWith('/'),
        isSymlink: isSymlinkEntry(entry),
        index,
      }
    })
    const result = planZipEntries(raw)
    if (!result.ok) throw new ApiError(400, result.error.code)
    const plan = result.plan

    const files = plan.files.map((file) => {
      const entry = entries[file.index]
      if (!entry) throw new ApiError(400, 'zip_invalid')
      return { entry, targetPath: file.targetPath }
    })

    // Pass 1: inflate everything and throw it away. The plan already capped the
    // declared total, and no entry may exceed its declared size.
    let totalBytes = 0
    for (const { entry } of files) {
      try {
        await inflateEntry(zipfile, entry, () => {})
      } catch (err) {
        throw err instanceof ApiError ? err : new ApiError(400, 'zip_invalid')
      }
      totalBytes += entry.uncompressedSize
    }

    // Pass 2: upload. After a failure the queued uploads are skipped and the
    // running ones awaited, so nothing keeps writing once this has thrown.
    const limit = pLimit(opts.concurrency ?? 8)
    const prefix = siteObjectPrefix(opts.siteId)
    const objectNames = files.map((file) => `${prefix}${file.targetPath}`)
    let failed = false
    const uploads = await Promise.allSettled(
      files.map(({ entry, targetPath }) =>
        limit(async () => {
          if (failed) return
          try {
            const data = await readEntry(zipfile, entry)
            await opts.storage.save(`${prefix}${targetPath}`, data, {
              contentType: contentTypeOf(targetPath, data),
            })
          } catch (err) {
            failed = true
            throw err
          }
        }),
      ),
    )
    const failure = uploads.find((u) => u.status === 'rejected')
    if (failure) throw failure.reason

    return { fileCount: files.length, totalBytes, objectNames }
  } finally {
    zipfile.close()
  }
}
