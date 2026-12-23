# ADR(Architecture Decision Record)

altdrop の設計判断を、**コンテキスト → 決定 → 検討した代替案 → 結果(トレードオフ)**の形で記録する。

設計文書([docs/design/](../design/))が「**今どうなっているか**」を示すのに対し、ADR は「**なぜそうなったか**、何を却下したか、何を代償として受け入れたか」を残す。特に方針転換した決定([ADR-0007](./0007-csp-sandbox-isolation.md) → [ADR-0008](./0008-separate-site-serving-origin.md))は、経緯そのものに価値がある。

## 索引

| # | タイトル | ステータス | 日付 |
|---|---|---|---|
| [0001](./0001-single-cloud-run-service.md) | 単一 Cloud Run サービス構成 | 承認済み | 2026-08-01 |
| [0002](./0002-direct-iap-on-cloud-run.md) | 認証は Cloud Run 直接 IAP | 承認済み | 2026-08-01 |
| [0003](./0003-cloud-run-domain-mapping.md) | 独自ドメインは Cloud Run ドメインマッピング(Preview リスク受容) | 承認済み | 2026-08-01 |
| [0004](./0004-gcs-custom-metadata-as-source-of-truth.md) | データストアを持たず GCS カスタムメタデータを真実の源にする | 承認済み | 2026-08-01 |
| [0005](./0005-vite-react-spa-dashboard.md) | ダッシュボードは Vite + React SPA(Next.js 不採用) | 承認済み | 2026-08-01 |
| [0006](./0006-path-based-public-urls.md) | 公開 URL はパス方式(サイトごとのサブドメインを採用しない) | 承認済み | 2026-08-01 |
| [0007](./0007-csp-sandbox-isolation.md) | アップロードされたサイトを CSP sandbox で隔離する | 置き換え済み(→ [0008](./0008-separate-site-serving-origin.md)) | 2026-08-01 |
| [0008](./0008-separate-site-serving-origin.md) | サイト配信を別オリジンに分離する | 承認済み | 2026-08-01 |
| [0009](./0009-server-initiated-resumable-upload.md) | アップロードはサーバー起点 resumable セッション | 承認済み | 2026-08-01 |
| [0010](./0010-require-index-html.md) | zip は index.html 必須で拒否する | 承認済み | 2026-08-01 |
| [0011](./0011-explicit-redeploy.md) | 明示的な再デプロイ(同名自動上書きを採用しない) | 承認済み | 2026-08-01 |
| [0012](./0012-list-visibility-own-sites-only.md) | サイト一覧は自分のみ・全体一覧は管理者限定 | 承認済み | 2026-08-01 |
| [0013](./0013-expiry-batch-deletion.md) | 期限は既定 30 日・日次 batch で削除(Custom-Time ライフサイクルを採用しない) | 承認済み | 2026-08-01 |
| [0014](./0014-upload-limits.md) | アップロード上限を zip 100 MiB / 展開後 512 MiB / 5,000 ファイルに絞る | 承認済み | 2026-08-01 |
| [0015](./0015-environment-identifier-prd.md) | 環境識別子は `prd`(`prod` ではない) | 承認済み | 2026-08-01 |
| [0016](./0016-claude-code-action-via-bedrock.md) | Claude Code Action は AWS Bedrock 経由 | 承認済み | 2026-08-01 |
| [0017](./0017-monitoring-without-uptime-checks.md) | 監視は Cloud Monitoring → Slack、外形監視は行わない | 承認済み | 2026-08-01 |
| [0018](./0018-wif-and-gitlab-flow.md) | GitHub→GCP 認証は WIF(SA impersonation)、GitLab Flow で main→dev / production→prd | 承認済み | 2026-08-01 |
| [0019](./0019-local-bucket-seeding-via-compose.md) | ローカルエミュレータのバケットは compose の起動コマンドで用意する | 承認済み | 2026-08-02 |
| [0020](./0020-iap-members-instead-of-workspace-domain.md) | IAP のアクセス許可は Workspace ドメイン固定ではなく IAM メンバー list で受け取る | 承認済み | 2026-08-02 |
| [0021](./0021-sandbox-environment-naming.md) | 検証用の使い捨て環境は独立した env 名を持ち、ディレクトリごと gitignore する | 承認済み | 2026-08-02 |
| [0022](./0022-referer-rescue-for-absolute-paths.md) | 絶対パス参照は Referer を使って元のサイトへ戻す | 承認済み | 2026-12-23 |
| [0023](./0023-publish-what-was-dropped.md) | 投下物は公開できる形に整えてから検証する | 承認済み | 2026-12-23 |
| [0024](./0024-redeploy-never-shortens-expiry.md) | 再デプロイは期限を短くしない([0011](./0011-explicit-redeploy.md) の期限リセットのみ置き換え) | 承認済み | 2026-12-23 |

## 運用ルール

- **新しい決定は新しい ADR を追加する**。番号は連番(`NNNN-kebab-title.md`)で、欠番も再利用もしない
- **既存 ADR の本文は書き換えない**。ADR は「その時点で何を知っていて、何を根拠に決めたか」の記録であり、後から知ったことで塗り替えると記録としての価値が失われる。誤字の修正は可
- **決定を覆すときは、既存 ADR のステータスを「置き換え済み(→ ADR-NNNN)」に変え、新しい ADR を追加する**。ステータス行と索引の更新だけが、既存 ADR に対して許される変更。新しい ADR 側からは「関連」で旧 ADR を参照し、**なぜ置き換えたのか**をコンテキストに書く
- **ステータス**は `承認済み` / `置き換え済み(→ ADR-NNNN)` の 2 つだけを使う
- **「結果」にはマイナス面を必ず書く**。トレードオフのない決定は ADR にする価値がない
- 検証済みの技術的事実(GA 時期・制限値・公式ドキュメントの記述)は設計文書から引き継ぐ。出典は [docs/design/](../design/) 各文書の `Sources` を参照

## フォーマット

```markdown
# ADR-NNNN: タイトル

- **ステータス**: 承認済み | 置き換え済み(→ [ADR-NNNN](./NNNN-....md))
- **日付**: YYYY-MM-DD
- **関連**: [ADR-NNNN](./NNNN-....md) など(無ければ省略)

## コンテキスト

(何を解決しようとしていたか。制約は何だったか。事実ベースで書く)

## 決定

(何を選んだか。断定形で)

## 検討した代替案

| 代替案 | 却下した理由 |
|---|---|

## 結果

(この決定が生む良い面と、受け入れたコスト・制約の両方を書く)
```
