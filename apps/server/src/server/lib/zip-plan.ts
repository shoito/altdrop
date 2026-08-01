// Pure zip entry validation and extraction planning (no Node dependencies —
// the SPA reuses this module for the pre-upload index.html check).
// See docs/design/application.md §4.3.

import {
  MAX_ENTRY_PATH_BYTES,
  MAX_FILE_COUNT,
  MAX_SINGLE_FILE_BYTES,
  MAX_UNCOMPRESSED_BYTES,
} from '@altdrop/shared/limits'

export interface RawZipEntry {
  /** Entry path as recorded in the central directory. */
  path: string
  uncompressedSize: number
  isDirectory: boolean
  isSymlink: boolean
  /** Position of the entry in the archive (used to open its read stream later). */
  index: number
}

export type PathRejectReason =
  | 'empty'
  | 'absolute'
  | 'drive-letter'
  | 'backslash'
  | 'control-char'
  | 'bad-segment'
  | 'too-long'

export type ValidatePathResult =
  | { ok: true; path: string }
  | { ok: false; reason: PathRejectReason }

// biome-ignore lint/suspicious/noControlCharactersInRegex: intentionally rejecting control chars in zip entry paths (zip-slip hardening)
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/
const DRIVE_LETTER = /^[a-zA-Z]:/
const utf8ByteLength = (s: string): number => new TextEncoder().encode(s).length

/** Validate a single (file) entry path. Returns the NFC-normalized path on success. */
export function validateEntryPath(rawPath: string): ValidatePathResult {
  const path = rawPath.normalize('NFC')
  if (path.length === 0) return { ok: false, reason: 'empty' }
  if (path.includes('\\')) return { ok: false, reason: 'backslash' }
  if (CONTROL_CHARS.test(path)) return { ok: false, reason: 'control-char' }
  if (path.startsWith('/')) return { ok: false, reason: 'absolute' }
  if (DRIVE_LETTER.test(path)) return { ok: false, reason: 'drive-letter' }
  if (path.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) {
    return { ok: false, reason: 'bad-segment' }
  }
  if (utf8ByteLength(path) > MAX_ENTRY_PATH_BYTES) return { ok: false, reason: 'too-long' }
  return { ok: true, path }
}

export type ZipPlanError =
  | { code: 'invalid_path'; path: string; reason: PathRejectReason }
  | { code: 'symlink'; path: string }
  | { code: 'too_many_entries' }
  | { code: 'file_too_large'; path: string }
  | { code: 'total_too_large' }
  | { code: 'empty_zip' }
  | { code: 'missing_index_html' }

export interface PlannedFile {
  /** Archive entry index (last-wins after dedupe). */
  index: number
  /** Path inside the archive (normalized). */
  sourcePath: string
  /** Path under sites/{siteId}/ after single-top-dir strip. */
  targetPath: string
  declaredBytes: number
}

export interface ZipPlan {
  files: PlannedFile[]
  /** Stripped single top-level directory, or null when nothing was stripped. */
  strippedPrefix: string | null
  totalDeclaredBytes: number
}

export type PlanResult = { ok: true; plan: ZipPlan } | { ok: false; error: ZipPlanError }

/** Detect a single shared top-level directory (only when every file sits below one). */
function detectSingleTopDir(paths: string[]): string | null {
  let top: string | null = null
  for (const p of paths) {
    const i = p.indexOf('/')
    if (i < 0) return null
    const seg = p.slice(0, i)
    if (top === null) top = seg
    else if (top !== seg) return null
  }
  return top
}

/**
 * Validate all entries and produce an upload plan. Any single violation rejects
 * the whole archive. Duplicate paths (including case-only differences) are
 * last-wins. index.html must exist at the (post-strip) root.
 */
export function planZipEntries(entries: RawZipEntry[]): PlanResult {
  // Last-wins dedupe map keyed by lower-cased path.
  const seen = new Map<string, { path: string; index: number; declaredBytes: number }>()
  let fileCount = 0
  let totalDeclaredBytes = 0

  for (const entry of entries) {
    if (entry.isDirectory || entry.path.endsWith('/')) continue
    const validated = validateEntryPath(entry.path)
    if (!validated.ok) {
      return {
        ok: false,
        error: { code: 'invalid_path', path: entry.path, reason: validated.reason },
      }
    }
    if (entry.isSymlink) return { ok: false, error: { code: 'symlink', path: validated.path } }
    fileCount += 1
    if (fileCount > MAX_FILE_COUNT) return { ok: false, error: { code: 'too_many_entries' } }
    if (entry.uncompressedSize > MAX_SINGLE_FILE_BYTES) {
      return { ok: false, error: { code: 'file_too_large', path: validated.path } }
    }
    totalDeclaredBytes += entry.uncompressedSize
    if (totalDeclaredBytes > MAX_UNCOMPRESSED_BYTES) {
      return { ok: false, error: { code: 'total_too_large' } }
    }
    seen.set(validated.path.toLowerCase(), {
      path: validated.path,
      index: entry.index,
      declaredBytes: entry.uncompressedSize,
    })
  }

  if (seen.size === 0) return { ok: false, error: { code: 'empty_zip' } }

  const deduped = [...seen.values()]
  const strippedPrefix = detectSingleTopDir(deduped.map((f) => f.path))
  const files: PlannedFile[] = deduped.map((f) => ({
    index: f.index,
    sourcePath: f.path,
    targetPath: strippedPrefix ? f.path.slice(strippedPrefix.length + 1) : f.path,
    declaredBytes: f.declaredBytes,
  }))

  if (!files.some((f) => f.targetPath === 'index.html')) {
    return { ok: false, error: { code: 'missing_index_html' } }
  }

  return { ok: true, plan: { files, strippedPrefix, totalDeclaredBytes } }
}
