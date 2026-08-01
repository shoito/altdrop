import { MAX_ZIP_BYTES } from '@altdrop/shared/limits'
import { useState } from 'react'
import { api, readErrorMessage } from './api-client'
import { apiErrorMessage } from './messages'
import { uploadZip } from './uploader'
import { type DroppedFile, listZipEntries, makeZip, precheckEntries } from './zip'

// Upload state machine: zip (if folder) -> pre-check -> create/redeploy
// session -> chunked PUT -> finalize (with 503 retry).

export type UploadPhase =
  | { step: 'idle' }
  | { step: 'zipping' }
  | { step: 'uploading'; sent: number; total: number }
  | { step: 'finalizing' }
  | { step: 'done'; siteId: string; url: string; expiresAt: string }
  | { step: 'error'; message: string }

const FINALIZE_RETRIES = 5

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function useUpload(onFinished: () => void) {
  const [phase, setPhase] = useState<UploadPhase>({ step: 'idle' })

  async function run(data: Uint8Array, title: string | undefined, redeploySiteId?: string) {
    if (data.byteLength > MAX_ZIP_BYTES) {
      setPhase({ step: 'error', message: apiErrorMessage('zip_too_large') })
      return
    }
    const zipBytes = data.byteLength
    const started = redeploySiteId
      ? await api.sites[':siteId'].redeploy.$post({
          param: { siteId: redeploySiteId },
          json: { zipBytes },
        })
      : await api.sites.$post({ json: { title, zipBytes } })
    if (!started.ok) {
      setPhase({ step: 'error', message: await readErrorMessage(started) })
      return
    }
    const { siteId, uploadUrl } = await started.json()

    setPhase({ step: 'uploading', sent: 0, total: zipBytes })
    try {
      await uploadZip(uploadUrl, data, (sent, total) =>
        setPhase({ step: 'uploading', sent, total }),
      )
    } catch (err) {
      console.error(err)
      setPhase({
        step: 'error',
        message: 'アップロードを完了できませんでした。通信状況を確認して、もう一度お試しください。',
      })
      return
    }

    setPhase({ step: 'finalizing' })
    for (let attempt = 0; ; attempt += 1) {
      const res = await api.sites[':siteId'].finalize.$post({ param: { siteId } })
      if (res.ok) {
        const { site } = await res.json()
        setPhase({ step: 'done', siteId, url: site.url, expiresAt: site.expiresAt })
        onFinished()
        return
      }
      if (res.status === 503 && attempt < FINALIZE_RETRIES) {
        const retryAfter = Number(res.headers.get('retry-after') ?? '5')
        await sleep(Math.max(1, retryAfter) * 1000)
        continue
      }
      setPhase({ step: 'error', message: await readErrorMessage(res) })
      return
    }
  }

  async function startFolder(files: DroppedFile[], redeploySiteId?: string) {
    setPhase({ step: 'zipping' })
    try {
      const entries = files.map((f) => ({ name: f.path, originalSize: f.file.size }))
      const problem = precheckEntries(entries)
      if (problem) {
        setPhase({ step: 'error', message: problem })
        return
      }
      const data = await makeZip(files)
      const first = files[0]?.path ?? ''
      const topDir = first.includes('/') ? first.split('/')[0] : undefined
      await run(data, redeploySiteId ? undefined : topDir, redeploySiteId)
    } catch (err) {
      console.error(err)
      setPhase({
        step: 'error',
        message:
          'フォルダから zip を作成できませんでした。中身を確認して、もう一度お試しください。',
      })
    }
  }

  async function startZipFile(file: File, redeploySiteId?: string) {
    setPhase({ step: 'zipping' })
    try {
      const data = new Uint8Array(await file.arrayBuffer())
      const entries = await listZipEntries(data)
      const problem = precheckEntries(entries)
      if (problem) {
        setPhase({ step: 'error', message: problem })
        return
      }
      const title = redeploySiteId ? undefined : file.name.replace(/\.zip$/i, '')
      await run(data, title, redeploySiteId)
    } catch (err) {
      console.error(err)
      setPhase({ step: 'error', message: apiErrorMessage('zip_invalid') })
    }
  }

  return {
    phase,
    startFolder,
    startZipFile,
    /** Surface a drop-zone rejection in the panel's error banner. */
    fail: (message: string) => setPhase({ step: 'error', message }),
    reset: () => setPhase({ step: 'idle' }),
  }
}
