import { unzip, type Zippable, zip } from 'fflate'
import { planZipEntries, type RawZipEntry, type ZipPlanError } from '../../server/lib/zip-plan'

// Browser-side zip helpers: folder traversal (webkitGetAsEntry), store-mode
// zipping via fflate, and the pre-upload index.html check that mirrors the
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
  return [...list].map((file) => ({
    path: file.webkitRelativePath !== '' ? file.webkitRelativePath : file.name,
    file,
  }))
}

/** Zip files in store mode (level 0) — content is typically pre-compressed assets. */
export async function makeZip(files: DroppedFile[]): Promise<Uint8Array> {
  const input: Zippable = {}
  for (const f of files) {
    input[f.path] = [new Uint8Array(await f.file.arrayBuffer()), { level: 0 }]
  }
  return new Promise((resolve, reject) => {
    zip(input, { level: 0 }, (err, data) => (err ? reject(err) : resolve(data)))
  })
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
          entries.push({ name: info.name, originalSize: info.originalSize })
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

function describePlanError(error: ZipPlanError): string {
  switch (error.code) {
    case 'missing_index_html':
      return 'index.html がルートに見つかりません(単一トップフォルダは除いた位置)。'
    case 'empty_zip':
      return 'ファイルが 1 つも含まれていません。'
    case 'too_many_entries':
      return 'ファイル数が上限(5,000)を超えています。'
    case 'file_too_large':
      return `ファイルが大きすぎます: ${error.path}`
    case 'total_too_large':
      return '展開後の合計サイズが上限(512 MiB)を超えています。'
    case 'symlink':
      return `シンボリックリンクは含められません: ${error.path}`
    case 'invalid_path':
      return `不正なパスが含まれています: ${error.path}`
  }
}
