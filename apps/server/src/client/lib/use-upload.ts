import { MAX_ZIP_BYTES } from '@altdrop/shared/limits'
import { useState } from 'react'
import { api, readErrorMessage } from './api-client'
import { apiErrorMessage } from './messages'
import { uploadZip } from './uploader'
import { type DroppedFile, htmlTitle, listZipEntries, makeZip, precheckEntries } from './zip'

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
const CONNECTION_FAILED =
  'アップロードを完了できませんでした。通信状況を確認して、もう一度お試しください。'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function useUpload(onFinished: () => void) {
  const [phase, setPhase] = useState<UploadPhase>({ step: 'idle' })

  const fail = (message: string) => setPhase({ step: 'error', message })

  async function run(data: Uint8Array, title: string | undefined, redeploySiteId?: string) {
    try {
      await publish(data, title, redeploySiteId)
    } catch (err) {
      console.error(err)
      fail(CONNECTION_FAILED)
    }
  }

  async function publish(data: Uint8Array, title: string | undefined, redeploySiteId?: string) {
    const zipBytes = data.byteLength
    if (zipBytes > MAX_ZIP_BYTES) return fail(apiErrorMessage('zip_too_large'))

    const started = redeploySiteId
      ? await api.sites[':siteId'].redeploy.$post({
          param: { siteId: redeploySiteId },
          json: { zipBytes },
        })
      : await api.sites.$post({ json: { title, zipBytes } })
    if (!started.ok) return fail(await readErrorMessage(started))
    const { siteId, uploadUrl } = await started.json()

    // A failed first publish would sit in the ledger as "uploading" until the
    // daily batch; remove it. Best effort, the batch is still the backstop.
    const discard = async () => {
      if (redeploySiteId) return
      await api.sites[':siteId'].$delete({ param: { siteId } }).catch(console.error)
    }

    setPhase({ step: 'uploading', sent: 0, total: zipBytes })
    try {
      await uploadZip(uploadUrl, data, (sent, total) =>
        setPhase({ step: 'uploading', sent, total }),
      )
    } catch (err) {
      await discard()
      throw err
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
      // The archive itself was refused, so this upload can never succeed.
      if (res.status === 400 || res.status === 413) await discard()
      return fail(await readErrorMessage(res))
    }
  }

  async function startFolder(files: DroppedFile[], redeploySiteId?: string) {
    setPhase({ step: 'zipping' })
    let data: Uint8Array
    try {
      const problem = precheckEntries(
        files.map((f) => ({ name: f.path, originalSize: f.file.size })),
      )
      if (problem) return fail(problem)
      data = await makeZip(files)
    } catch (err) {
      console.error(err)
      return fail(
        'フォルダから zip を作成できませんでした。中身を確認して、もう一度お試しください。',
      )
    }
    const first = files[0]?.path ?? ''
    const topDir = first.includes('/') ? first.split('/')[0] : undefined
    await run(data, topDir, redeploySiteId)
  }

  async function startZipFile(file: File, redeploySiteId?: string) {
    setPhase({ step: 'zipping' })
    let data: Uint8Array
    try {
      data = new Uint8Array(await file.arrayBuffer())
      const problem = precheckEntries(await listZipEntries(data))
      if (problem) return fail(problem)
    } catch (err) {
      console.error(err)
      return fail(apiErrorMessage('zip_invalid'))
    }
    await run(data, file.name.replace(/\.zip$/i, ''), redeploySiteId)
  }

  /** A lone HTML file is the whole site, whatever it is called (ADR-0023). */
  async function startHtmlFile(file: File, redeploySiteId?: string) {
    setPhase({ step: 'zipping' })
    let data: Uint8Array
    let title: string
    try {
      const problem = precheckEntries([{ name: 'index.html', originalSize: file.size }])
      if (problem) return fail(problem)
      title = htmlTitle(await file.text(), file.name)
      data = await makeZip([{ path: 'index.html', file }])
    } catch (err) {
      console.error(err)
      return fail('ファイルを読み取れませんでした。もう一度選び直してください。')
    }
    await run(data, title, redeploySiteId)
  }

  return {
    phase,
    startFolder,
    startZipFile,
    startHtmlFile,
    /** Surface a drop-zone rejection in the panel's error banner. */
    fail,
    reset: () => setPhase({ step: 'idle' }),
  }
}
