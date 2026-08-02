import type { SiteSummary } from '@altdrop/shared/schemas'
import { useState } from 'react'
import { formatBytes, formatCountdown, formatDate } from '../lib/format'
import type { UploadPhase } from '../lib/use-upload'
import type { DroppedFile } from '../lib/zip'
import { DropZone } from './drop-zone'

interface UploadFlowProps {
  phase: UploadPhase
  redeployTarget: SiteSummary | null
  onFolder: (files: DroppedFile[]) => void
  onZip: (file: File) => void
  onError: (message: string) => void
  onCancelRedeploy: () => void
  onReset: () => void
}

// Drop zone + progress + link slip. When redeployTarget is set the next
// drop replaces that site's content (same siteId / URL).

export function UploadFlow({
  phase,
  redeployTarget,
  onFolder,
  onZip,
  onError,
  onCancelRedeploy,
  onReset,
}: UploadFlowProps) {
  const busy = phase.step === 'zipping' || phase.step === 'uploading' || phase.step === 'finalizing'
  const [copied, setCopied] = useState(false)

  function copyClaim(url: string) {
    navigator.clipboard.writeText(url)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="panel">
      <span className="eyebrow">公開期間 30 日 / 期限後は自動削除</span>
      {redeployTarget && (
        <div className="banner banner-notice">
          <p className="banner-message">
            再デプロイ対象: <strong>{redeployTarget.title}</strong>(URL は変わりません)
          </p>
          <button type="button" className="btn btn-secondary" onClick={onCancelRedeploy}>
            キャンセル
          </button>
        </div>
      )}
      <DropZone disabled={busy} onFolder={onFolder} onZip={onZip} onError={onError} />
      {phase.step === 'zipping' && (
        <p className="muted" role="status">
          zip を作成しています…
        </p>
      )}
      {phase.step === 'uploading' && (
        <div>
          {/* The byte counter is hidden from the live region so the phase is
              announced once; the progress bar carries the moving value. */}
          <p className="muted" role="status">
            アップロード中{' '}
            <span aria-hidden="true">
              <span className="data">{formatBytes(phase.sent)}</span> /{' '}
              <span className="data">{formatBytes(phase.total)}</span>
            </span>
          </p>
          <div
            className="progress"
            role="progressbar"
            aria-label="アップロードの進捗"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.floor((phase.sent / phase.total) * 100)}
          >
            <div
              className="progress-bar"
              style={{ width: `${Math.floor((phase.sent / phase.total) * 100)}%` }}
            />
          </div>
        </div>
      )}
      {phase.step === 'finalizing' && (
        <div>
          <p className="muted" role="status">
            公開処理中…
          </p>
          {/* extraction cannot report progress, so the bar stays indeterminate
              and reports no value */}
          <div className="progress is-indeterminate" role="progressbar" aria-label="公開処理">
            <div className="progress-bar" />
          </div>
        </div>
      )}
      {phase.step === 'done' && (
        <div className="link-slip" role="status">
          <span className="eyebrow">引換番号</span>
          <a className="link-slip-url" href={phase.url} target="_blank" rel="noreferrer">
            {phase.url}
          </a>
          <div className="link-slip-foot">
            <span className="link-slip-expiry">
              期限 {formatDate(phase.expiresAt)} / {formatCountdown(phase.expiresAt)}
            </span>
            <button type="button" className="btn btn-primary" onClick={() => copyClaim(phase.url)}>
              {copied ? 'コピーしました' : 'URL をコピー'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={onReset}>
              閉じる
            </button>
          </div>
        </div>
      )}
      {phase.step === 'error' && (
        <div className="banner banner-error" role="alert">
          <p className="banner-message">{phase.message}</p>
          <button type="button" className="btn btn-secondary" onClick={onReset}>
            閉じる
          </button>
        </div>
      )}
    </div>
  )
}
