// Paths owned by the Hono app (never the SPA). Single source of truth shared by
// the SPA fallback in index.ts and the Vite dev-server proxy in vite.config.ts —
// adding a route here is the only step needed to keep both in sync.

export const RESERVED_PREFIXES = ['/api', '/s', '/gcs-upload', '/healthz', '/robots.txt']

export function isReservedPath(path: string): boolean {
  return RESERVED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))
}
