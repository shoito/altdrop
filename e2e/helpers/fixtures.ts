import { zipSync } from 'fflate'

// In-memory zip fixtures. Store mode (level 0) keeps generation deterministic
// and fast; the server re-validates entries on finalize anyway.

const enc = new TextEncoder()

export function indexHtml(marker: string): string {
  return `<!doctype html><meta charset="utf-8"><title>e2e</title><h1>${marker}</h1><link rel="stylesheet" href="assets/app.css">`
}

export function assetCss(marker: string): string {
  return `/* ${marker} */ body { margin: 0; }`
}

/** Valid site zip: index.html + one asset, both containing the marker. */
export function makeSiteZip(marker: string): Uint8Array {
  return zipSync(
    {
      'index.html': [enc.encode(indexHtml(marker)), { level: 0 }],
      'assets/app.css': [enc.encode(assetCss(marker)), { level: 0 }],
    },
    { level: 0 },
  )
}

/** Zip-slip attack fixture: contains a `../` path entry. */
export function makeZipSlipZip(): Uint8Array {
  return zipSync(
    {
      'index.html': [enc.encode(indexHtml('slip')), { level: 0 }],
      '../evil.html': [enc.encode('<h1>evil</h1>'), { level: 0 }],
    },
    { level: 0 },
  )
}

/** Zip without index.html at the root (rejected before upload by the SPA). */
export function makeNoIndexZip(): Uint8Array {
  return zipSync({ 'readme.txt': [enc.encode('no index here'), { level: 0 }] }, { level: 0 })
}

/** Unique marker/title per test to keep table rows unambiguous. */
export function uniqueMarker(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
}
