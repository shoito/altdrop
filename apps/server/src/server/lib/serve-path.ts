import { isSiteId } from '@altdrop/shared/meta-keys'

// Pure request resolution for site serving (§3.6 step 3).

export type ResolveResult = { ok: true; objectPath: string } | { ok: false }

/**
 * Resolve the path portion after `/s/{siteId}/` to an object path.
 * - percent-decodes (invalid encoding -> reject)
 * - rejects `..` segments, NUL, and backslashes
 * - normalizes to NFC, the form objects are stored in (zip-plan.ts)
 * - appends index.html for '' or trailing '/'
 */
export function resolveSitePath(rawRest: string): ResolveResult {
  let decoded: string
  try {
    decoded = decodeURIComponent(rawRest).normalize('NFC')
  } catch {
    return { ok: false }
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return { ok: false }
  if (decoded.split('/').some((seg) => seg === '..')) return { ok: false }
  const objectPath = decoded === '' || decoded.endsWith('/') ? `${decoded}index.html` : decoded
  return { ok: true, objectPath }
}

/** True when the last path segment contains a dot (treated as a file name). */
export function lastSegmentHasDot(path: string): boolean {
  const seg = path.split('/').pop() ?? ''
  return seg.includes('.')
}

/** siteId of the hosted page a request came from, or null (ADR-0022). */
export function refererSiteId(referer: string | undefined, sitesOrigin: string): string | null {
  const prefix = `${sitesOrigin}/s/`
  if (!referer?.startsWith(prefix)) return null
  const siteId = referer.slice(prefix.length).split('/', 1)[0] ?? ''
  return isSiteId(siteId) ? siteId : null
}

export type RangeResult = { start: number; end: number } | 'unsatisfiable' | null

/**
 * Parse a single-range `Range` header. Null means "ignore it and send the whole
 * file" (absent, malformed, or multi-range), as RFC 9110 §14.2 permits.
 */
export function parseRange(header: string | undefined, size: number): RangeResult {
  const m = header?.match(/^bytes=(\d*)-(\d*)$/)
  if (!m || (m[1] === '' && m[2] === '')) return null
  if (m[1] === '') {
    const suffix = Number(m[2])
    if (suffix === 0 || size === 0) return 'unsatisfiable'
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }
  const start = Number(m[1])
  const end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  if (m[2] !== '' && Number(m[2]) < start) return null
  if (start >= size) return 'unsatisfiable'
  return { start, end }
}

/** Weak ETag comparison: compression on the way out turns "x" into W/"x". */
export function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false
  const bare = (tag: string) => tag.trim().replace(/^W\//, '')
  return ifNoneMatch.split(',').some((tag) => tag.trim() === '*' || bare(tag) === bare(etag))
}
