import { DEFAULT_EXPIRY_DAYS, MAX_EXPIRY_FROM_NOW_DAYS } from '@altdrop/shared/limits'
import type { SiteSummary } from '@altdrop/shared/schemas'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api, readErrorMessage } from '../lib/api-client'
import { atExpiryCap, expiryLevel, formatBytes, formatCountdown, formatDate } from '../lib/format'
import { COPY_FAILED, userError, userMessage } from '../lib/messages'
import { useCopy } from '../lib/use-copy'
import { ConfirmDialog } from './confirm-dialog'

interface SiteTableProps {
  scope: 'mine' | 'all'
  me: { email: string; isAdmin: boolean }
  onRedeploy: (site: SiteSummary) => void
}

const ACTION_FAILED = '操作を完了できませんでした。通信状況を確認して、もう一度お試しください。'

export function SiteTable({ scope, me, onRedeploy }: SiteTableProps) {
  const queryClient = useQueryClient()
  const [confirmTarget, setConfirmTarget] = useState<SiteSummary | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const { copied, copy } = useCopy(() => setActionError(COPY_FAILED))

  const sitesQuery = useQuery({
    queryKey: ['sites', scope],
    queryFn: async () => {
      const res = await api.sites.$get({ query: { scope } })
      if (!res.ok) throw userError(await readErrorMessage(res))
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
      if (!res.ok) throw userError(await readErrorMessage(res))
    },
    onSuccess: invalidate,
    onError: (err) => setActionError(userMessage(err, ACTION_FAILED)),
  })

  const deleteMutation = useMutation({
    mutationFn: async (siteId: string) => {
      const res = await api.sites[':siteId'].$delete({ param: { siteId } })
      if (!res.ok) throw userError(await readErrorMessage(res))
    },
    onSuccess: invalidate,
    onError: (err) => setActionError(userMessage(err, ACTION_FAILED)),
  })

  if (sitesQuery.isPending) return <p className="muted">読み込み中…</p>
  if (sitesQuery.isError)
    return (
      <div className="banner banner-error" role="alert">
        <p className="banner-message">
          サイト一覧を読み込めませんでした。ページを再読み込みしてください。
        </p>
      </div>
    )

  const sites = sitesQuery.data
  const canModify = (site: SiteSummary) =>
    me.isAdmin || site.owner.toLowerCase() === me.email.toLowerCase()

  return (
    <>
      {actionError && (
        <div className="banner banner-error" role="alert">
          <p className="banner-message">{actionError}</p>
        </div>
      )}
      {sites.length === 0 ? (
        // One line, not a panel: the empty ledger should point at the next
        // action and the custody rule, then get out of the way.
        <p className="empty">
          {scope === 'mine'
            ? '公開中のサイトはまだありません。フォルダ、zip、HTML ファイルをドロップすると 30 日間公開されます。'
            : '公開中のサイトはありません。'}
        </p>
      ) : (
        <div className="ledger-wrap">
          <table className="ledger">
            <thead>
              <tr>
                <th>タイトル</th>
                <th>URL</th>
                {/* the owner is always the viewer in the "mine" scope */}
                {scope === 'all' && <th>所有者</th>}
                <th>作成日</th>
                <th>期限</th>
                <th>サイズ</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {sites.map((site) => {
                const uploading = site.state === 'uploading'
                // The expiry cell is the alarm: amber inside three days, red
                // on the final day. No other cell may use those colours.
                const level = expiryLevel(site.expiresAt)
                const expiryClass =
                  level === 'final'
                    ? 'col-expiry cell-expiring is-final'
                    : level === 'soon'
                      ? 'col-expiry cell-expiring'
                      : 'col-expiry'
                return (
                  <tr key={site.siteId}>
                    {/* data-label carries the column name into the stacked
                        layout, where the header row is gone. */}
                    <td className="col-title cell-title">
                      {site.title} {uploading && <span className="badge">アップロード中</span>}
                    </td>
                    <td className="col-url" data-label="URL">
                      {uploading ? (
                        <span className="muted">-</span>
                      ) : (
                        <span className="cell-url">
                          <a
                            className="site-id"
                            href={site.url}
                            target="_blank"
                            rel="noreferrer"
                            title={site.url}
                          >
                            {site.siteId}
                          </a>
                          <button
                            type="button"
                            className="btn btn-secondary btn-copy"
                            onClick={() => {
                              setActionError(null)
                              copy(site.url)
                            }}
                          >
                            {copied === site.url ? 'コピーしました' : 'コピー'}
                          </button>
                        </span>
                      )}
                    </td>
                    {scope === 'all' && (
                      <td className="col-owner cell-owner" data-label="所有者">
                        {site.owner}
                      </td>
                    )}
                    <td className="col-created" data-label="作成日">
                      {formatDate(site.createdAt)}
                    </td>
                    <td className={expiryClass} data-label="期限">
                      <span className="cell-expiry">
                        <span>{formatCountdown(site.expiresAt)}</span>
                        <span className="expiry-date">{formatDate(site.expiresAt)}</span>
                      </span>
                    </td>
                    <td className="col-size" data-label="サイズ">
                      {formatBytes(site.sizeBytes)}
                    </td>
                    <td className="col-actions">
                      {canModify(site) && (
                        <span className="row-actions">
                          {/* a stalled upload can only be thrown away */}
                          {!uploading && (
                            <>
                              <button
                                type="button"
                                className="btn btn-secondary"
                                disabled={extendMutation.isPending || atExpiryCap(site.expiresAt)}
                                title={
                                  atExpiryCap(site.expiresAt)
                                    ? `延長の上限(${MAX_EXPIRY_FROM_NOW_DAYS} 日先)に達しています`
                                    : undefined
                                }
                                onClick={() => {
                                  setActionError(null)
                                  extendMutation.mutate(site.siteId)
                                }}
                              >
                                +30日
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => onRedeploy(site)}
                              >
                                再デプロイ
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            className="btn btn-danger"
                            onClick={() => setConfirmTarget(site)}
                          >
                            削除
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmDialog
        open={confirmTarget !== null}
        siteTitle={confirmTarget?.title ?? ''}
        uploading={confirmTarget?.state === 'uploading'}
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
