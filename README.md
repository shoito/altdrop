# altdrop

![altdrop](./docs/ogp.png)

組織内向け静的サイト即席ホスティング(Cloudflare Drop 代替)。

フォルダ / zip / HTML ファイル 1 つをブラウザにドラッグ&ドロップすると GCS に展開保存され、`https://altdrop-sites.<domain>/s/{siteId}/`(ダッシュボードとは別オリジン)で即座に組織内公開される。ダッシュボードで一覧・期限延長(デフォルト 30 日、上限 now+90 日)・即時削除・再デプロイ(URL 維持で中身差し替え)ができる。全体を IAP(Google Workspace)で保護し、組織外からはアクセス不可。

## 必須要件

> [!IMPORTANT]
> **デプロイ先の GCP プロジェクトは Google Cloud 組織(Google Workspace / Cloud Identity)の配下にある必要がある**。組織のないプロジェクト(個人の Gmail アカウントで作ったものなど)では altdrop は動作しない。

Cloud Run の直接 IAP 統合は **Google 管理 OAuth クライアント**を使う([ADR-0002](./docs/adr/0002-direct-iap-on-cloud-run.md))。このクライアントは組織配下のプロジェクトにしか存在しないため、組織がないと IAP が認証画面を出せない。

厄介なのは**失敗の出方**で、実測で次のように壊れる。

| 段階 | 結果 |
|---|---|
| `terraform apply` | **成功する**(`iap_enabled = true` も通り、Cloud Run は `Ready` になる) |
| 実際のリクエスト | **HTTP 502** — `Empty Google Account OAuth client ID(s)/secret(s).` |
| `gcloud iap oauth-brands list` | `INVALID_ARGUMENT: Project must belong to an organization.` |

**この 502 は設定漏れではなく、Terraform でも gcloud でも埋められない。** OAuth ブランドの作成自体が組織を要求し、かつ Cloud Run 直接 IAP にはカスタム OAuth クライアントを紐づける口が無い(`google_cloud_run_v2_service` の IAP 属性は `iap_enabled` のみ、`google_iap_settings` は Cloud Run リソースを受け付けない)。カスタムクライアントは LB + backend service 経路専用の機能である。

その他の前提は [infrastructure.md §10](./docs/design/infrastructure.md) を参照。

## アーキテクチャ

pnpm + turbo モノレポ、単一 Cloud Run サービス構成。DB はなく、メタデータは GCS オブジェクトの custom metadata で管理する。

```mermaid
flowchart LR
  subgraph User["組織内ユーザー(ブラウザ)"]
    SPA["ダッシュボード SPA<br/>(Vite + React)"]
  end

  subgraph GCP["GCP(dev / prd, asia-northeast1)"]
    IAP["IAP(Cloud Run 直接統合)"]
    subgraph RUN["Cloud Run service: altdrop(Hono)"]
      S1["/ → SPA 静的配信"]
      S2["/api/* → 管理 API(Hono RPC)"]
      S3["/s/:siteId/* → サイト配信(別オリジン、Host 振り分け)"]
    end
    JOB["Cloud Run Jobs: altdrop-batch<br/>(期限切れ削除・GC、日次)"]
    GCS[("GCS: altdrop-{env}-sites")]
  end

  SPA -->|HTTPS| IAP --> RUN
  RUN <--> GCS
  JOB --> GCS
```

| パッケージ | 役割 |
|---|---|
| `apps/server` | Hono + Vite React SPA 同居(:8787)。API / サイト配信 / zip 展開 |
| `apps/batch` | 期限切れサイトの日次削除(Cloud Run Jobs + Scheduler) |
| `packages/shared` | メタデータキー・zod スキーマ・上限値の単一の真実 |
| `e2e` | Playwright E2E(fake-gcs-server + ビルド済み server) |

## セットアップ

前提: Node.js >= 24、pnpm 11(`packageManager` 準拠)、Docker(fake-gcs-server 用)。

```bash
pnpm install
docker compose up -d gcs   # fake-gcs-server のみ起動
pnpm dev                   # Vite dev server (:5173) + Hono (:8787 ダッシュボード / :8788 サイト配信)
```

`.env.example` を `.env.local` にコピーしておくこと(`SITES_ORIGIN` 未設定は起動時エラー。`SITES_PORT` 未設定だと :8788 が listen されず、公開したサイトを開けない)。

エミュレータ上のバケット `altdrop-local-sites` は gcs コンテナが起動のたびに用意する([ADR-0019](./docs/adr/0019-local-bucket-seeding-via-compose.md))。データは `.local/gcs-data/` に永続化されるので、まっさらに戻したいときはこのディレクトリごと削除して `docker compose restart gcs`。

http://localhost:5173 でダッシュボードが開く。認証は `AUTH_MODE=emulate`(`x-dev-user` ヘッダ)でエミュレートされる。

コンテナ込みの本番同等スタックは `docker compose up -d`(server + gcs)。

> **Apple Container を使う場合**: Apple Container は Compose 未対応のため、[Container-Compose](https://github.com/Mcrich23/Container-Compose) 経由で `compose.yaml` を利用する(または Docker / OrbStack を使う)。

### 品質チェック

```bash
pnpm lint                                        # biome(ルート一括)
pnpm turbo run typecheck test build [--affected]
```

## E2E テスト

fake-gcs-server + ビルド済み server(Playwright の webServer が起動)で実行する。

```bash
docker compose -f compose.e2e.yaml up -d
pnpm turbo run build --filter=@altdrop/server
pnpm --filter @altdrop/e2e test:e2e
```

Claude Code では `/e2e [grep]` に集約されている。

## デプロイ / ブランチ運用(GitLab Flow)

```
feature/* ──PR──▶ main(= dev 環境へ自動デプロイ)──昇格PR──▶ production(= prd へ自動デプロイ)
hotfix/*  ──PR──▶ production ──back-merge PR──▶ main
```

- 通常開発: `feature/*` → PR(CI: lint / typecheck / test / build / E2E)→ squash merge → main push で dev へ自動デプロイ
- リリース: `/release`(昇格 PR: main → production)。merge は merge commit。prd デプロイは Environment `prd` の required reviewers が最終ゲート
- hotfix: production から `hotfix/*` → PR → merge 後すぐ back-merge PR(production → main)
- CI はイメージ差し替えのみを担当。サービス設定・インフラは Terraform 管理(`terraform.yml` で plan / apply)
- 切り戻し: `rollback.yml`(workflow_dispatch)でトラフィックを旧リビジョンへ切替(詳細: [docs/design/cicd.md](./docs/design/cicd.md) §7)

## 設計ドキュメント

- [docs/design/overview.md](./docs/design/overview.md) — アーキテクチャ設計の入口(目的・非目標・データ / セキュリティ / 運用モデル)
- [docs/adr/](./docs/adr/README.md) — **設計判断の記録(ADR)**。なぜその選択をしたか、何を却下したか
- [DESIGN.md](./DESIGN.md) — ビジュアルアイデンティティ([google-labs-code/design.md](https://github.com/google-labs-code/design.md) 形式)
- [docs/design/application.md](./docs/design/application.md) — アプリケーション設計
- [docs/design/infrastructure.md](./docs/design/infrastructure.md) — インフラ設計(Terraform / IAP / GCS / 監視)
- [docs/design/cicd.md](./docs/design/cicd.md) — CI/CD・テスト・開発体験設計

## ライセンス

[MIT License](./LICENSE)
