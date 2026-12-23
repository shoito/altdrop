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

  if (meQuery.isPending)
    return (
      <main>
        <p className="muted">読み込み中…</p>
      </main>
    )
  if (meQuery.isError)
    return (
      <main>
        <div className="banner banner-error" role="alert">
          <p className="banner-message">
            サインイン情報を確認できませんでした。ページを再読み込みしてください。
          </p>
        </div>
      </main>
    )
  const me = meQuery.data

  return (
    <>
      <header className="app-header">
        <h1 className="wordmark">altdrop</h1>
        <nav className="app-nav">
          <a href="/" className={`nav-link${view === 'mine' ? ' is-active' : ''}`}>
            マイサイト
          </a>
          {me.isAdmin && (
            <a href="/all" className={`nav-link${view === 'all' ? ' is-active' : ''}`}>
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
            onHtml={(file: File) => upload.startHtmlFile(file, redeployTarget?.siteId)}
            // Drop-zone rejections show inline in the panel they concern.
            onError={upload.fail}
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
            <li>
              フォルダ、zip、HTML ファイルのいずれかをドロップすると 30 日間公開されます(最長 90
              日まで延長可)。
            </li>
            <li>
              サイトのトップ階層に index.html が必要です(zip
              の中がフォルダ1つだけの場合は、そのフォルダの直下)。HTML ファイル 1
              つだけなら、名前は何でもかまいません。
            </li>
            <li>.git、.env、.DS_Store などの公開に不要なファイルは自動で除外されます。</li>
            <li>
              公開先は /s/サイトID/ の下です。/assets/…
              のような絶対パスの読み込みは自動で補正されますが、URL
              のパスで画面を切り替えるアプリは、ビルド時に相対パス(Vite なら base:
              './')とハッシュ形式のルーティングにしてください。
            </li>
            <li>zip 上限 100 MiB / 展開後 512 MiB / 5,000 ファイル。</li>
            <li>
              サイトは配信専用ドメインで動作し、ダッシュボードとはオリジンが分離されています(初回のみ
              IAP のサインインが別途必要です)。
            </li>
            <li>
              再デプロイは URL を維持したまま中身を差し替えます(期限が 30 日より短ければ、今日から
              30 日後まで延びます)。
            </li>
          </ul>
        </details>
      </main>
    </>
  )
}
