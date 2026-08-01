import type { SiteSummary } from '@altdrop/shared/schemas'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { SiteTable } from './components/site-table'
import { UploadFlow } from './components/upload-flow'
import { api, readErrorMessage } from './lib/api-client'
import { useUpload } from './lib/use-upload'
import type { DroppedFile } from './lib/zip'

// Views: '/' = drop zone + my sites, '/all' = all sites (admin only).
// Navigation is plain links; the server serves index.html for both paths.

export function App() {
  const queryClient = useQueryClient()
  const view: 'mine' | 'all' = location.pathname === '/all' ? 'all' : 'mine'
  const [redeployTarget, setRedeployTarget] = useState<SiteSummary | null>(null)

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      const res = await api.me.$get()
      if (!res.ok) throw new Error(await readErrorMessage(res))
      return res.json()
    },
  })

  const upload = useUpload(() => {
    setRedeployTarget(null)
    queryClient.invalidateQueries({ queryKey: ['sites'] })
  })

  if (meQuery.isPending) return <main>読み込み中…</main>
  if (meQuery.isError) return <main className="error">認証情報の取得に失敗しました。</main>
  const me = meQuery.data

  return (
    <>
      <header>
        <h1>altdrop</h1>
        <nav>
          <a href="/" className={view === 'mine' ? 'active' : undefined}>
            マイサイト
          </a>
          {me.isAdmin && (
            <a href="/all" className={view === 'all' ? 'active' : undefined}>
              全サイト
            </a>
          )}
        </nav>
        <span className="me">{me.email}</span>
      </header>
      <main>
        {view === 'mine' && (
          <UploadFlow
            phase={upload.phase}
            redeployTarget={redeployTarget}
            onFolder={(files: DroppedFile[]) => upload.startFolder(files, redeployTarget?.siteId)}
            onZip={(file: File) => upload.startZipFile(file, redeployTarget?.siteId)}
            onError={(message) => {
              // Surface drop-zone errors through the same phase display.
              upload.reset()
              alert(message)
            }}
            onCancelRedeploy={() => setRedeployTarget(null)}
            onReset={upload.reset}
          />
        )}
        <SiteTable
          scope={view}
          me={me}
          onRedeploy={(site) => {
            setRedeployTarget(site)
            window.scrollTo({ top: 0, behavior: 'smooth' })
          }}
        />
        <details className="help">
          <summary>ヘルプ / 配信制約</summary>
          <ul>
            <li>フォルダまたは zip をドロップすると 30 日間公開されます(最長 90 日まで延長可)。</li>
            <li>公開ルートに index.html が必要です(単一トップフォルダは自動で除かれます)。</li>
            <li>zip 上限 100 MiB / 展開後 512 MiB / 5,000 ファイル。</li>
            <li>
              配信ページはサンドボックス化されます。タグ読み込み(&lt;script&gt; / &lt;link&gt; /
              &lt;img&gt; など)は動作しますが、ページ内 JS からの fetch / XHR / WebSocket / Service
              Worker は利用できません(JSON を fetch する SPA は動作しません)。
            </li>
            <li>再デプロイは URL を維持したまま中身を差し替えます(期限は +30 日にリセット)。</li>
          </ul>
        </details>
      </main>
    </>
  )
}
