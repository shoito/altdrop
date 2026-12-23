// Entry-name decoding and the exclusion list. Shared by the server pipeline and
// the SPA pre-check so both see the same names (ADR-0023). No Node dependencies.

/**
 * Decode a raw zip entry name. Only names flagged as UTF-8 declare their
 * encoding; unflagged ones are UTF-8 from macOS Finder and Shift_JIS from
 * Japanese Windows, and the two are told apart by strict UTF-8 validity.
 * Backslash separators (older .NET archivers) become '/'. Path validation runs
 * on the result, so nothing decoded here can escape the site.
 */
export function decodeEntryName(raw: Uint8Array, flaggedUtf8: boolean): string {
  let name: string
  try {
    name = new TextDecoder('utf-8', { fatal: !flaggedUtf8, ignoreBOM: true }).decode(raw)
  } catch {
    name = new TextDecoder('shift_jis').decode(raw)
  }
  return name.replaceAll('\\', '/')
}

/** OS metadata and version control, matched against every path segment. */
const EXCLUDED_SEGMENTS = new Set([
  '__macosx',
  '.ds_store',
  'thumbs.db',
  'desktop.ini',
  '.git',
  '.svn',
  '.hg',
])

/**
 * Files that come along with a folder but never belong to the site: Finder and
 * Explorer metadata, AppleDouble (`._*`), VCS data, and `.env*`, which usually
 * holds secrets.
 */
export function isExcludedPath(path: string): boolean {
  return path
    .toLowerCase()
    .split('/')
    .some(
      (seg) =>
        EXCLUDED_SEGMENTS.has(seg) ||
        seg.startsWith('._') ||
        seg === '.env' ||
        seg.startsWith('.env.'),
    )
}
