import { MAX_TITLE_LENGTH } from '@altdrop/shared/limits'
import { unzip, type Zippable, zip } from 'fflate'
import { decodeEntryName, isExcludedPath } from '../../shared/zip-names.js'
import { planZipEntries, type RawZipEntry, type ZipPlanError } from '../../shared/zip-plan.js'
import { apiErrorMessage } from './messages'

// Browser-side zip helpers: folder traversal (webkitGetAsEntry), zipping via
// fflate, and the pre-upload index.html check that mirrors the
// server-side plan (single-top-dir strip included).

export interface DroppedFile {
  /** Relative path inside the dropped folder (or bare file name). */
  path: string
  file: File
}

function readEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject))
}

function fileOf(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject))
}

async function walkEntry(entry: FileSystemEntry, out: DroppedFile[]): Promise<void> {
  // Skipped here rather than later: walking a .git directory takes seconds.
  if (isExcludedPath(entry.name)) return
  if (entry.isFile) {
    const file = await fileOf(entry as FileSystemFileEntry)
    out.push({ path: entry.fullPath.replace(/^\//, ''), file })
    return
  }
  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    // readEntries returns results in batches; loop until empty.
    for (;;) {
      const batch = await readEntries(reader)
      if (batch.length === 0) break
      for (const child of batch) await walkEntry(child, out)
    }
  }
}

/** Recursively collect files from a drop event (webkitGetAsEntry). */
export async function collectDroppedFiles(items: DataTransferItemList): Promise<DroppedFile[]> {
  const entries: FileSystemEntry[] = []
  for (const item of items) {
    const entry = item.webkitGetAsEntry()
    if (entry) entries.push(entry)
  }
  const out: DroppedFile[] = []
  for (const entry of entries) await walkEntry(entry, out)
  return out
}

/** Collect files from an <input type="file" webkitdirectory> selection. */
export function collectInputFiles(list: FileList): DroppedFile[] {
  return [...list]
    .map((file) => ({
      path: file.webkitRelativePath !== '' ? file.webkitRelativePath : file.name,
      file,
    }))
    .filter((f) => !isExcludedPath(f.path))
}

export function isHtmlFile(name: string): boolean {
  return /\.html?$/i.test(name)
}

/** Title for a lone HTML file: its own <title>, otherwise the file name. */
export function htmlTitle(html: string, fileName: string): string {
  const title = new DOMParser().parseFromString(html, 'text/html').title.trim()
  // U+FFFD: the file is not UTF-8, so its title cannot be read here.
  if (title && !title.includes('\uFFFD')) return title.slice(0, MAX_TITLE_LENGTH)
  return fileName.replace(/\.html?$/i, '')
}

/** Everything else is already compressed (images, fonts, media) and is stored. */
const DEFLATABLE = /\.(?:html?|css|m?js|json|map|svg|xml|txt|md|csv|wasm|ttf|otf)$/i

/** Zip a folder. Text is deflated so it uploads faster and stays under the cap. */
export async function makeZip(files: DroppedFile[]): Promise<Uint8Array> {
  const input: Zippable = {}
  for (const f of files) {
    const level = DEFLATABLE.test(f.path) ? 6 : 0
    input[f.path] = [new Uint8Array(await f.file.arrayBuffer()), { level }]
  }
  return new Promise((resolve, reject) => {
    zip(input, (err, data) => (err ? reject(err) : resolve(data)))
  })
}

/**
 * fflate reads names without the UTF-8 flag as Latin-1, one char per byte, so
 * the bytes can be recovered and decoded the way the server does.
 */
function normalizeName(name: string): string {
  const bytes = new Uint8Array(name.length)
  for (let i = 0; i < name.length; i += 1) {
    const code = name.charCodeAt(i)
    if (code > 0xff) return name // flagged UTF-8, already decoded
    bytes[i] = code
  }
  return decodeEntryName(bytes, false)
}

/** List entry names/sizes from a zip's central directory without inflating. */
export function listZipEntries(
  data: Uint8Array,
): Promise<{ name: string; originalSize: number }[]> {
  return new Promise((resolve, reject) => {
    const entries: { name: string; originalSize: number }[] = []
    unzip(
      data,
      {
        filter: (info) => {
          entries.push({ name: normalizeName(info.name), originalSize: info.originalSize })
          return false // never inflate
        },
      },
      (err) => (err ? reject(err) : resolve(entries)),
    )
  })
}

/**
 * Pre-upload check reusing the server-side plan logic. Returns null when OK,
 * or a human-readable error message.
 */
export function precheckEntries(entries: { name: string; originalSize: number }[]): string | null {
  const raw: RawZipEntry[] = entries.map((e, index) => ({
    path: e.name,
    uncompressedSize: e.originalSize,
    isDirectory: e.name.endsWith('/'),
    isSymlink: false,
    index,
  }))
  const result = planZipEntries(raw)
  if (result.ok) return null
  return describePlanError(result.error)
}

/**
 * Same wording whether the rejection is caught here or by the server, so the
 * person never sees two explanations of one rule. The offending path is
 * appended when the error names one.
 */
function describePlanError(error: ZipPlanError): string {
  const message = apiErrorMessage(error.code)
  return 'path' in error ? `${message}(該当: ${error.path})` : message
}
