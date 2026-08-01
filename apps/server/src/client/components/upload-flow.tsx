import type { SiteSummary } from '@altdrop/shared/schemas'
import { formatBytes } from '../lib/format'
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

// Drop zone + progress display. When redeployTarget is set the next drop
// replaces that site's content (same siteId / URL).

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

  return (
    <div className="panel">
      {redeployTarget && (
        <div className="redeploy-banner">
          再デプロイ対象: <strong>{redeployTarget.title}</strong>(URL は変わりません){' '}
          <button type="button" onClick={onCancelRedeploy}>
            キャンセル
          </button>
        </div>
      )}
      <DropZone disabled={busy} onFolder={onFolder} onZip={onZip} onError={onError} />
      {phase.step === 'zipping' && <p className="muted">zip を作成しています…</p>}
      {phase.step === 'uploading' && (
        <>
          <p className="muted">
            アップロード中… {formatBytes(phase.sent)} / {formatBytes(phase.total)}
          </p>
          <div className="progress">
            <div style={{ width: `${Math.floor((phase.sent / phase.total) * 100)}%` }} />
          </div>
        </>
      )}
      {phase.step === 'finalizing' && <p className="muted">公開処理中…</p>}
      {phase.step === 'done' && (
        <p>
          公開しました:{' '}
          <a href={`/s/${phase.siteId}/`} target="_blank" rel="noreferrer">
            /s/{phase.siteId}/
          </a>{' '}
          <button type="button" onClick={onReset}>
            OK
          </button>
        </p>
      )}
      {phase.step === 'error' && (
        <p className="error">
          {phase.message}{' '}
          <button type="button" onClick={onReset}>
            閉じる
          </button>
        </p>
      )}
    </div>
  )
}
