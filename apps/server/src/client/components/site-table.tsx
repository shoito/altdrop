import { DEFAULT_EXPIRY_DAYS } from '@altdrop/shared/limits'
import type { SiteSummary } from '@altdrop/shared/schemas'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api, readErrorMessage } from '../lib/api-client'
import { formatBytes, formatDate, isExpiringSoon } from '../lib/format'
import { ConfirmDialog } from './confirm-dialog'

interface SiteTableProps {
  scope: 'mine' | 'all'
  me: { email: string; isAdmin: boolean }
  onRedeploy: (site: SiteSummary) => void
}

export function SiteTable({ scope, me, onRedeploy }: SiteTableProps) {
  const queryClient = useQueryClient()
  const [confirmTarget, setConfirmTarget] = useState<SiteSummary | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const sitesQuery = useQuery({
    queryKey: ['sites', scope],
    queryFn: async () => {
      const res = await api.sites.$get({ query: { scope } })
      if (!res.ok) throw new Error(await readErrorMessage(res))
      return (await res.json()).sites
    },
    refetchInterval: 30_000,
  })

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['sites'] })

  const extendMutation = useMutation({
    mutationFn: async (siteId: string) => {
      const res = await api.sites[':siteId'].$patch({
        param: { siteId },
        json: { extendDays: DEFAULT_EXPIRY_DAYS },
      })
      if (!res.ok) throw new Error(await readErrorMessage(res))
    },
    onSuccess: invalidate,
    onError: (err) => setActionError(String(err)),
  })

  const deleteMutation = useMutation({
    mutationFn: async (siteId: string) => {
      const res = await api.sites[':siteId'].$delete({ param: { siteId } })
      if (!res.ok) throw new Error(await readErrorMessage(res))
    },
    onSuccess: invalidate,
    onError: (err) => setActionError(String(err)),
  })

  if (sitesQuery.isPending) return <p className="muted">読み込み中…</p>
  if (sitesQuery.isError)
    return <p className="error">一覧の取得に失敗しました: {String(sitesQuery.error)}</p>

  const sites = sitesQuery.data
  const canModify = (site: SiteSummary) => me.isAdmin || site.owner === me.email

  return (
    <>
      {actionError && <p className="error">{actionError}</p>}
      {sites.length === 0 ? (
        <p className="muted">サイトはまだありません。</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>タイトル</th>
              <th>URL</th>
              <th>所有者</th>
              <th>作成日</th>
              <th>期限</th>
              <th>サイズ</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {sites.map((site) => {
              const uploading = site.state === 'uploading'
              return (
                <tr key={site.siteId}>
                  <td>
                    {site.title} {uploading && <span className="badge">アップロード中</span>}
                  </td>
                  <td>
                    {uploading ? (
                      <span className="muted">-</span>
                    ) : (
                      <>
                        <a href={site.url} target="_blank" rel="noreferrer">
                          開く
                        </a>{' '}
                        <button
                          type="button"
                          onClick={() => navigator.clipboard.writeText(site.url)}
                        >
                          コピー
                        </button>
                      </>
                    )}
                  </td>
                  <td>{site.owner}</td>
                  <td>{formatDate(site.createdAt)}</td>
                  <td className={isExpiringSoon(site.expiresAt) ? 'expiring' : undefined}>
                    {formatDate(site.expiresAt)}
                  </td>
                  <td>{formatBytes(site.sizeBytes)}</td>
                  <td>
                    {canModify(site) && !uploading && (
                      <>
                        <button
                          type="button"
                          disabled={extendMutation.isPending}
                          onClick={() => {
                            setActionError(null)
                            extendMutation.mutate(site.siteId)
                          }}
                        >
                          +30日
                        </button>
                        <button type="button" onClick={() => onRedeploy(site)}>
                          再デプロイ
                        </button>
                        <button
                          type="button"
                          className="danger"
                          onClick={() => setConfirmTarget(site)}
                        >
                          削除
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      <ConfirmDialog
        open={confirmTarget !== null}
        message={`「${confirmTarget?.title ?? ''}」を削除します。よろしいですか?`}
        onConfirm={() => {
          if (confirmTarget) {
            setActionError(null)
            deleteMutation.mutate(confirmTarget.siteId)
          }
          setConfirmTarget(null)
        }}
        onCancel={() => setConfirmTarget(null)}
      />
    </>
  )
}
