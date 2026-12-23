// Upload and lifecycle limits — single source of truth for server, batch, SPA, and e2e.
// See docs/design/application.md §4.3.

export const MAX_ZIP_BYTES = 100 * 1024 * 1024 // 100 MiB
export const MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024 // 512 MiB
export const MAX_FILE_COUNT = 5_000
export const MAX_SINGLE_FILE_BYTES = 100 * 1024 * 1024 // 100 MiB
// GCS object name limit is 1024 bytes; leave room for the "sites/{siteId}/" prefix.
export const MAX_ENTRY_PATH_BYTES = 500

export const MAX_TITLE_LENGTH = 200

export const DEFAULT_EXPIRY_DAYS = 30
// expires-at may never exceed now + this many days (extension cap).
export const MAX_EXPIRY_FROM_NOW_DAYS = 90
// Sites stuck in state=uploading are garbage-collected by batch after this.
export const UPLOAD_GC_HOURS = 24

export const DAY_MS = 24 * 60 * 60 * 1000
