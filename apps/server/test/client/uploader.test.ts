import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { uploadZip as uploadZipWithBackoff } from '../../src/client/lib/uploader.js'

// The production upload path (absolute session URI -> 8 MiB chunks + 308
// continuation) never runs in integration/E2E, where the relative proxy URL
// forces a single PUT. These tests drive it through a scripted XHR double.

/** Same uploader with the retry backoff disabled. */
const uploadZip = (url: string, data: Uint8Array, onProgress: (sent: number) => void) =>
  uploadZipWithBackoff(url, data, onProgress, 0)

const CHUNK = 8 * 1024 * 1024
const SESSION_URL = 'https://storage.googleapis.com/upload/session'

/** One scripted XHR outcome, consumed in order by the double below. */
interface Scripted {
  status?: number
  /** Value of the Range response header (GCS style: "bytes=0-<end>"). */
  range?: string
  /** Fail the request at the transport level (xhr.onerror). */
  networkError?: boolean
}

interface SentRequest {
  url: string
  contentRange: string | undefined
  bodyBytes: number
}

const script: Scripted[] = []
const sent: SentRequest[] = []

class FakeXhr {
  status = 0
  upload = { onprogress: null as ((e: ProgressEvent) => void) | null }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  private url = ''
  private requestHeaders: Record<string, string> = {}
  private responseHeaders: Record<string, string> = {}

  open(_method: string, url: string): void {
    this.url = url
  }

  setRequestHeader(name: string, value: string): void {
    this.requestHeaders[name.toLowerCase()] = value
  }

  getResponseHeader(name: string): string | null {
    return this.responseHeaders[name.toLowerCase()] ?? null
  }

  send(body: Uint8Array): void {
    const next = script.shift()
    if (!next) throw new Error('unexpected extra request')
    sent.push({
      url: this.url,
      contentRange: this.requestHeaders['content-range'],
      bodyBytes: body.byteLength,
    })
    queueMicrotask(() => {
      if (next.networkError) {
        this.onerror?.()
        return
      }
      this.status = next.status ?? 200
      this.responseHeaders = next.range ? { range: next.range } : {}
      this.upload.onprogress?.({ lengthComputable: true, loaded: body.byteLength } as ProgressEvent)
      this.onload?.()
    })
  }
}

function collectProgress(): { seen: number[]; onProgress: (sent: number) => void } {
  const seen: number[] = []
  return { seen, onProgress: (bytes: number) => seen.push(bytes) }
}

beforeEach(() => {
  script.length = 0
  sent.length = 0
  // biome-ignore lint/suspicious/noExplicitAny: minimal XHR double, not the full interface
  globalThis.XMLHttpRequest = FakeXhr as any
})

afterEach(() => {
  expect(script, 'scripted responses left unconsumed').toEqual([])
})

describe('uploadZip chunking', () => {
  it.each([
    {
      name: '308 with a Range header resumes at the committed end',
      totalBytes: CHUNK + 1000,
      script: [{ status: 308, range: 'bytes=0-4194303' }, { status: 200 }],
      expectedRanges: [
        `bytes 0-${CHUNK - 1}/${CHUNK + 1000}`,
        `bytes 4194304-${CHUNK + 999}/${CHUNK + 1000}`,
      ],
    },
    {
      name: '308 without a Range header falls back to the chunk end',
      totalBytes: CHUNK + 10,
      script: [{ status: 308 }, { status: 201 }],
      expectedRanges: [
        `bytes 0-${CHUNK - 1}/${CHUNK + 10}`,
        `bytes ${CHUNK}-${CHUNK + 9}/${CHUNK + 10}`,
      ],
    },
    {
      name: 'splits a body larger than two chunks into 8 MiB PUTs',
      totalBytes: 2 * CHUNK + 5,
      script: [
        { status: 308, range: `bytes=0-${CHUNK - 1}` },
        { status: 308, range: `bytes=0-${2 * CHUNK - 1}` },
        { status: 200 },
      ],
      expectedRanges: [
        `bytes 0-${CHUNK - 1}/${2 * CHUNK + 5}`,
        `bytes ${CHUNK}-${2 * CHUNK - 1}/${2 * CHUNK + 5}`,
        `bytes ${2 * CHUNK}-${2 * CHUNK + 4}/${2 * CHUNK + 5}`,
      ],
    },
  ])('$name', async ({ totalBytes, script: scripted, expectedRanges }) => {
    script.push(...scripted)
    const progress = collectProgress()
    await uploadZip(SESSION_URL, new Uint8Array(totalBytes), progress.onProgress)

    expect(sent.map((r) => r.contentRange)).toEqual(expectedRanges)
    expect(sent.every((r) => r.url === SESSION_URL)).toBe(true)
    // The final callback always reports the full size.
    expect(progress.seen.at(-1)).toBe(totalBytes)
  })

  it('sends a relative (proxy) URL as a single PUT', async () => {
    const total = 3 * CHUNK
    script.push({ status: 200 })
    await uploadZip('/gcs-upload/abc', new Uint8Array(total), () => {})

    expect(sent).toHaveLength(1)
    expect(sent[0]?.bodyBytes).toBe(total)
    expect(sent[0]?.contentRange).toBe(`bytes 0-${total - 1}/${total}`)
  })
})

describe('uploadZip retries', () => {
  it.each([
    { name: 'a 5xx response', failure: { status: 503 }, message: /HTTP 503/ },
    { name: 'a network error', failure: { networkError: true }, message: /network error/ },
  ])('gives up after 3 retries of $name', async ({ failure, message }) => {
    // 1 initial attempt + MAX_CHUNK_RETRIES retries, then the failure escapes.
    script.push(failure, failure, failure, failure)
    await expect(uploadZip(SESSION_URL, new Uint8Array(10), () => {})).rejects.toThrow(message)
    expect(sent).toHaveLength(4)
  })

  it('resets the retry counter after a committed chunk', async () => {
    // 3 failures, then a 308 (counter back to 0), then 3 more failures still
    // leave room for the final success.
    script.push(
      { status: 500 },
      { status: 500 },
      { status: 500 },
      { status: 308, range: `bytes=0-${CHUNK - 1}` },
      { status: 500 },
      { status: 500 },
      { status: 500 },
      { status: 200 },
    )
    const progress = collectProgress()
    const total = CHUNK + 100
    await uploadZip(SESSION_URL, new Uint8Array(total), progress.onProgress)

    expect(sent).toHaveLength(8)
    expect(sent.at(-1)?.contentRange).toBe(`bytes ${CHUNK}-${total - 1}/${total}`)
    expect(progress.seen.at(-1)).toBe(total)
  })

  it.each([200, 201])('treats HTTP %i as completion', async (status) => {
    script.push({ status })
    const progress = collectProgress()
    await uploadZip(SESSION_URL, new Uint8Array(100), progress.onProgress)

    expect(sent).toHaveLength(1)
    expect(progress.seen.at(-1)).toBe(100)
  })

  it('throws on a non-retryable status', async () => {
    script.push({ status: 410 })
    await expect(uploadZip(SESSION_URL, new Uint8Array(10), () => {})).rejects.toThrow(/HTTP 410/)
    expect(sent).toHaveLength(1)
  })
})
