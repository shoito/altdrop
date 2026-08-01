// Pure request-path resolution for site serving (§3.6 step 3).

export type ResolveResult = { ok: true; objectPath: string } | { ok: false }

/**
 * Resolve the path portion after `/s/{siteId}/` to an object path.
 * - percent-decodes (invalid encoding -> reject)
 * - rejects `..` segments, NUL, and backslashes
 * - appends index.html for '' or trailing '/'
 */
export function resolveSitePath(rawRest: string): ResolveResult {
  let decoded: string
  try {
    decoded = decodeURIComponent(rawRest)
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
