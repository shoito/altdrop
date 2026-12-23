// Chunked resumable upload: 8 MiB PUTs with Content-Range via XHR so we get
// upload progress events. A 308 response means "continue"; its Range header
// tells us how far the server got (used to resume after a failed chunk).

const CHUNK_BYTES = 8 * 1024 * 1024
const MAX_CHUNK_RETRIES = 3
const RETRY_BASE_MS = 1000

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

interface ChunkResult {
  status: number
  /** Committed end offset (exclusive) parsed from the Range header, if any. */
  committedEnd?: number
}

function putChunk(
  url: string,
  data: Uint8Array,
  start: number,
  end: number,
  total: number,
  onProgress: (sentBytes: number) => void,
): Promise<ChunkResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.setRequestHeader('Content-Range', `bytes ${start}-${end - 1}/${total}`)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(start + e.loaded)
    }
    xhr.onerror = () => reject(new Error('network error'))
    xhr.onload = () => {
      let committedEnd: number | undefined
      const range = xhr.getResponseHeader('Range')
      const m = range?.match(/bytes=\d+-(\d+)/)
      if (m?.[1] !== undefined) committedEnd = Number(m[1]) + 1
      resolve({ status: xhr.status, committedEnd })
    }
    // slice() copies into a fresh ArrayBuffer-backed view (XHR body type).
    xhr.send(data.slice(start, end))
  })
}

/** Upload the whole zip; resolves when GCS acknowledges the final chunk. */
export async function uploadZip(
  url: string,
  data: Uint8Array,
  onProgress: (sentBytes: number, totalBytes: number) => void,
  retryBaseMs = RETRY_BASE_MS,
): Promise<void> {
  const total = data.byteLength
  // Proxy mode (relative URL, local/E2E): fake-gcs-server's resumable protocol
  // deviates from real GCS (may answer 200 instead of 308 mid-upload), so send
  // the whole body in one PUT. Chunked 308 continuation applies to the
  // absolute session URIs returned by real GCS in production.
  const chunkBytes = url.startsWith('/') ? total : CHUNK_BYTES
  let offset = 0
  let retries = 0
  // 1s, 2s, 4s: retrying at once would spend every attempt inside one blip.
  const backoff = () => sleep(retryBaseMs * 2 ** retries++)
  while (offset < total) {
    const end = Math.min(offset + chunkBytes, total)
    let result: ChunkResult
    try {
      result = await putChunk(url, data, offset, end, total, (sent) => onProgress(sent, total))
    } catch (err) {
      if (retries >= MAX_CHUNK_RETRIES) throw err
      await backoff()
      continue
    }
    if (result.status === 200 || result.status === 201) {
      onProgress(total, total)
      return
    }
    if (result.status === 308) {
      offset = result.committedEnd ?? end
      retries = 0
      continue
    }
    if (result.status >= 500 && retries < MAX_CHUNK_RETRIES) {
      await backoff()
      continue
    }
    throw new Error(`upload failed (HTTP ${result.status})`)
  }
  onProgress(total, total)
}
