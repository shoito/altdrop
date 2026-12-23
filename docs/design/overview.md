# altdrop 設計概要(Overview)

最終更新: 2026-12-23 / ステータス: 承認済み設計

**altdrop** は組織内向けの静的サイト即席ホスティング(Cloudflare Drop の代替)。フォルダまたは zip をブラウザにドラッグ&ドロップすると、GCS に展開保存され、IAP で保護された URL で即座に組織内へ公開される。

本ドキュメントはアーキテクチャ設計の入口として、目的・決定事項・アーキテクチャ・データ / セキュリティ / 運用モデルを示す。実装レベルの詳細は以下に分かれている。

| ドキュメント | 内容 |
|---|---|
| [docs/design/application.md](./application.md) | モノレポ構成 / server 全仕様(ルート・アップロード・zip 展開・配信)/ batch / ローカル開発 / テスト方針 |
| [docs/design/infrastructure.md](./infrastructure.md) | Terraform 構成 / IAP / ドメインマッピング / GCS / SA・IAM / WIF / 監視 / bootstrap 手順 |
| [docs/design/cicd.md](./cicd.md) | GitHub Actions / GitLab Flow / E2E / Claude Code Harness / ロールバック |
| [docs/adr/](../adr/README.md) | **設計判断の記録(ADR)** — 文脈・却下した代替案・トレードオフ |
| [README.md](../../README.md) | セットアップと日常の開発コマンド |

## 想定利用者と規模

組織内の開発者・デザイナー・PM(〜100 人)が、レビュー用のプレビュー、デモ、PoC、ドキュメントサイトを短期間共有するために使う。サイト 100 件・計 50GB / 環境、転送 10GB/月を想定。**恒久ホスティングではなく、期限付きの共有**が前提。

## 非目標(スコープ外)

- **恒久的な本番ホスティング** — 既定 30 日で自動削除される。恒久公開が必要なものは本サービスの対象外
- **組織外への共有** — 全体が IAP 配下で、Workspace 組織のメンバーしかアクセスできない。社外共有の導線は持たない
- **動的アプリケーションの実行** — 配信するのは静的ファイルのみ。サーバーサイド実行環境は提供しない
- **サイトごとの完全な相互隔離** — 全サイトが配信オリジンを共有する(§7)
- **大容量ファイルの保管** — zip 100 MiB / 展開後 512 MiB / 5,000 ファイルの上限を設け、動画置き場化などの誤用を抑止する

---

## 1. 目的

- フォルダ / zip / HTML ファイル 1 つをブラウザにドラッグ&ドロップすると、GCS に展開保存され `https://altdrop-sites.<domain>/s/{siteId}/` で即座に組織内公開される(ダッシュボードは `https://altdrop.<domain>`。配信を別オリジンにする理由は application.md §8)
- ダッシュボードで一覧(**自分のサイトのみ**。全サイト一覧は `ADMIN_EMAILS` の管理者のみ)・期限延長・即時削除・**再デプロイ(URL 維持で中身差し替え)**ができる。期限はデフォルト 30 日、延長上限は now+90 日
- 全体を IAP(Google Workspace)で保護。組織外からは一切アクセス不可

## 2. 設計判断の記録(ADR)

**個々の設計判断の文脈・却下した代替案・受け入れたトレードオフは [ADR](../adr/README.md) に記録している。**本書はそれらを俯瞰するための地図であり、判断の根拠を二重に持たない。

主要な判断:

| 判断 | ADR |
|---|---|
| 単一 Cloud Run サービス構成(ALB + 2 サービスからの簡素化) | [ADR-0001](../adr/0001-single-cloud-run-service.md) |
| 認証は Cloud Run 直接 IAP | [ADR-0002](../adr/0002-direct-iap-on-cloud-run.md) |
| 独自ドメインは Cloud Run ドメインマッピング(Preview リスク受容) | [ADR-0003](../adr/0003-cloud-run-domain-mapping.md) |
| DB を持たず GCS カスタムメタデータを真実の源にする | [ADR-0004](../adr/0004-gcs-custom-metadata-as-source-of-truth.md) |
| ダッシュボードは Vite + React SPA | [ADR-0005](../adr/0005-vite-react-spa-dashboard.md) |
| 公開 URL はパス方式 | [ADR-0006](../adr/0006-path-based-public-urls.md) |
| ~~CSP sandbox による隔離~~ → **配信オリジンの分離** | [ADR-0007](../adr/0007-csp-sandbox-isolation.md) → [ADR-0008](../adr/0008-separate-site-serving-origin.md) |
| サーバー起点 resumable アップロード | [ADR-0009](../adr/0009-server-initiated-resumable-upload.md) |
| index.html 必須 / 明示的な再デプロイ / 一覧は自分のみ | [0010](../adr/0010-require-index-html.md) · [0011](../adr/0011-explicit-redeploy.md) · [0012](../adr/0012-list-visibility-own-sites-only.md) |
| 期限 30 日 + 日次 batch 削除 / アップロード上限 | [0013](../adr/0013-expiry-batch-deletion.md) · [0014](../adr/0014-upload-limits.md) |
| 絶対パス参照の救済 / 投下物の整形(HTML 1 枚・除外リスト・日本語名) | [0022](../adr/0022-referer-rescue-for-absolute-paths.md) · [0023](../adr/0023-publish-what-was-dropped.md) |
| 環境識別子 `prd` / Claude Code Action は Bedrock 経由 | [0015](../adr/0015-environment-identifier-prd.md) · [0016](../adr/0016-claude-code-action-via-bedrock.md) |
| 外形監視を持たない監視設計 / WIF + GitLab Flow | [0017](../adr/0017-monitoring-without-uptime-checks.md) · [0018](../adr/0018-wif-and-gitlab-flow.md) |

## 3. 規約(ADR にしていない取り決め)

代替案の比較を伴わない、単なる取り決め。変更しても設計上のトレードオフは生じない。

| 項目 | 内容 |
|---|---|
| リージョン | asia-northeast1(dev / prd は別 GCP プロジェクト) |
| バケット命名 | `altdrop-{env}-sites`(env: dev / prd / local / e2e)、tfstate は `altdrop-{env}-tfstate` |
| メタデータキー | kebab-case の 8 キー。定義は `packages/shared/src/meta-keys.ts` のみが持つ |
| モノレポ | pnpm@11.3.0 + turbo。`apps/server` / `apps/batch` / `packages/shared` / `packages/storage` / `e2e` |
| サービスリソース | memory 2Gi / cpu 2 / concurrency 16 / timeout 900s。zip 展開はプロセス内セマフォで同時 2 件 |
| 認証エミュレーション | `AUTH_MODE=emulate` + `x-dev-user`。`NODE_ENV=production` では起動時エラー(フェイルクローズ) |
| デプロイ分担 | CI はイメージ差し替えのみ。サービス設定は Terraform 管理(`ignore_changes[image]`) |
| 配信キャッシュ | メタ情報は TTL 60s / 上限 1000 件。DELETE 時に invalidate。**本番は削除後最大 60 秒配信が残存しうる(仕様)** |

## 4. アーキテクチャ図

```mermaid
flowchart LR
  subgraph User["組織内ユーザー(ブラウザ)"]
    SPA["ダッシュボード SPA<br/>(Vite + React)"]
  end

  subgraph GCP["GCP プロジェクト(dev / prd, asia-northeast1)"]
    DM["ドメインマッピング(Preview) ×2<br/>altdrop.&lt;domain&gt;(ダッシュボード)<br/>altdrop-sites.&lt;domain&gt;(配信)"]
    IAP["IAP(Cloud Run 直接統合)<br/>Google Workspace 組織内限定"]
    subgraph RUN["Cloud Run service: altdrop(Hono, port 8787)"]
      S1["/ → SPA 静的配信(dist/public)"]
      S2["/api/* → 管理 API(Hono RPC)"]
      S3["/s/:siteId/* → サイト配信(別オリジン)"]
    end
    JOB["Cloud Run Jobs: altdrop-batch<br/>(期限切れ削除・GC)"]
    SCH["Cloud Scheduler<br/>JST 04:00 日次"]
    GCS[("GCS: altdrop-{env}-sites<br/>sites/ meta/ staging/")]
  end

  SPA -->|"HTTPS"| DM --> IAP --> RUN
  SPA -.->|"resumable セッション URI へ直 PUT(本番のみ。ローカルは /gcs-upload/* プロキシ)"| GCS
  RUN <--> GCS
  SCH -->|"OAuth トークンで jobs:run"| JOB
  JOB --> GCS
```

## 5. コンポーネント責務

| コンポーネント | 責務 |
|---|---|
| `apps/server`(Cloud Run service `altdrop`) | ①ダッシュボード SPA の静的配信、②`/api/*` 管理 API(作成 / finalize / 一覧 / 延長 / 削除、Hono RPC 型公開)、③`/s/{siteId}/*` サイト配信(配信オリジンのみ・ETag/304・Range・圧縮・404.html・410)、④zip 検証・展開(zip slip / zip bomb 対策)、⑤ローカル用 GCS アップロードプロキシ(`/gcs-upload/*`、emulate 時のみ)、⑥削除 / 延長の監査ログ出力 |
| `apps/batch`(Cloud Run Jobs `altdrop-batch`) | 日次: 期限切れサイト削除、中断アップロード GC(24h)、孤児オブジェクト GC。冪等・再実行安全。失敗時 exit 1 → Monitoring アラート |
| `packages/shared` | メタデータキー定義・zod スキーマ・サイズ上限等の定数の**単一の真実** |
| `e2e` | Playwright E2E(fake-gcs-server + ビルド済み server、`AUTH_MODE=emulate`) |
| Terraform | 全 GCP リソース(Cloud Run 設定・IAP・ドメインマッピング・GCS・監視・WIF)。イメージタグのみ CI 管理 |
| GitHub Actions | CI(lint/型/テスト/E2E)、イメージ build & デプロイ、terraform plan/apply、Claude Code レビュー、ロールバック |

## 6. データモデル

DB を持たず、**GCS のオブジェクトそのものが唯一の状態**。詳細は [docs/design/application.md](./application.md) §5。

バケット `altdrop-{env}-sites` に 3 つのプレフィックスを置く。

| プレフィックス | 内容 | ライフサイクル |
|---|---|---|
| `meta/{siteId}` | 0 バイトのマーカー。**custom metadata が真実の源** | サイト削除時に**最後に**消す(冪等性の要) |
| `sites/{siteId}/{path}` | 展開済みの静的ファイル | 期限切れ / 削除時に batch or API が prefix ごと削除 |
| `staging/{siteId}/site.zip` | アップロード直後の zip | `age=1d` のライフサイクルルールで自動削除 |

`meta/{siteId}` の custom metadata は kebab-case の 8 キー(`owner` / `created-at` / `expires-at` / `title` / `size-bytes` / `file-count` / `state` / `schema-version`)。定義は `packages/shared/src/meta-keys.ts` が単一の真実で、server・batch・SPA・E2E がすべてそこから import する。

`state` は `uploading` → `active` → `deleting` の状態機械。遷移は GCS の **generation / metageneration precondition** で楽観ロックし(新規作成は `ifGenerationMatch: 0`、更新は `ifMetagenerationMatch`)、競合は API では 409、batch ではスキップとして扱う。一覧は `objects.list(prefix="meta/")` 1 回(+ページング)で完成する。

## 7. セキュリティモデル

多層で守る。詳細は [docs/design/application.md](./application.md) §8、[docs/design/infrastructure.md](./infrastructure.md) §7。

| 層 | 対策 |
|---|---|
| ネットワーク境界 | 全体が **IAP(Cloud Run 直接統合)**配下。Google 管理 OAuth クライアントが Workspace 組織内限定を仕様として保証し、`run.app` 直接 URL も自動的に保護される |
| 認証 | `x-goog-iap-jwt-assertion` を JWKS で検証(ES256 / iss / aud)。**認可判断は JWT 検証結果のみ**を使い、`x-goog-authenticated-user-email` は参考情報に留める |
| 認可 | 延長・削除・再デプロイは owner または `ADMIN_EMAILS` のみ(`canModify` 1 箇所に集約)。全サイト一覧(`scope=all`)は admin 限定 |
| アップロードされた JS の隔離 | 配信を**別オリジン**にしてダッシュボード / API とクロスオリジンにする。API は CORS 応答を返さず、変更系は独自ヘッダ `x-altdrop-requested` を必須とし、IAP cookie は HttpOnly |
| zip の扱い | zip slip / シンボリックリンク / 制御文字 / パス長 / エントリ数 / 展開後サイズ / **ヘッダ詐称型 zip bomb**(実 inflate バイト数を計数)/ CRC-32 を検証し、1 件でも違反すれば全体を拒否。`.git` / `.env*` / OS メタデータは公開しない |
| 秘匿値 | resumable セッション URI は bearer トークン相当として扱い(ログ出力禁止・書込先は `staging/` 固定・age=1d)。GCP は WIF、AWS は OIDC で、長期キーをリポジトリに置かない |
| クローラー | `/robots.txt` で全面 Disallow、配信レスポンスに `X-Robots-Tag: noindex, nofollow`(IAP 配下で到達しないが多層防御) |

## 8. 運用モデル

| 項目 | 内容 |
|---|---|
| 期限 | 既定 30 日。UI から +30 日ずつ延長でき、上限は now+90 日 |
| 自動削除 | Cloud Run Jobs(`altdrop-batch`)を Cloud Scheduler が **JST 04:00 日次**実行。①期限切れ削除 ②中断アップロードの GC(24h)③孤児オブジェクト GC の 3 フェーズ。meta を最後に消す設計により、途中クラッシュしても再実行で完走する |
| 監視 | Cloud Monitoring から **Slack** へ通知。①**batch 実行失敗**(期限切れ削除の唯一の防衛線)②5xx 率 ③p95 レイテンシ。IAP 配下では外形監視が使えないためメトリクス / ログベース |
| 監査 | 削除・延長・再デプロイは `siteId` / `userEmail` / `action` を含む構造化ログを出力 |
| デプロイ | GitLab Flow(main → dev / production → prd)。CI はイメージ差し替えのみ、サービス設定は Terraform 管理 |
| ロールバック | `gcloud run services update-traffic` で旧リビジョンへ即時切り戻し(`rollback.yml`)。その後 revert PR でコードと稼働リビジョンを一致させる |

## 9. コスト概算(月額、dev + prd 合計、asia-northeast1)

前提: 組織内利用(〜100 人)、サイト 100 件・計 50GB/環境、転送 10GB/月、min_instances=0(コールドスタート数秒を許容)。

| 項目 | dev | prd | 備考 |
|---|---|---|---|
| Cloud Run(altdrop) | $0〜1 | $0〜3 | リクエスト課金のみ。min_instances=1 にする場合 +$10〜15 |
| Cloud Run Jobs(batch) | 〜$0 | 〜$0 | 日次数分 |
| Cloud Scheduler | $0 | $0 | 3 ジョブまで無料枠 |
| GCS(50GB/環境) | $1.2 | $1.2 | $0.023/GB/月 |
| Artifact Registry(〜5GB) | $0.5 | $0.5 | 0.5GB 無料枠超過分 $0.10/GB |
| IAP / ドメインマッピング / 証明書 | $0 | $0 | すべて無料(ドメインマッピングの証明書は Google 管理) |
| Logging / Monitoring | $0 | $0 | 無料枠(50GiB/月)内想定 |
| **合計** | **約 $2** | **約 $2〜5** | **総計 約 $4〜7/月**。旧設計(ALB あり)の約 $45〜55/月から約 9 割削減 |

## 10. 運用上の制約(既知)

設計判断そのものと却下した代替案は各 ADR の「検討した代替案」「結果」に記録している。ここには**運用時に踏みうる制約**だけを残す。

| 制約 | 内容 |
|---|---|
| サイト同士の相互干渉 | 全サイトが配信オリジンを共有するため、サイト A の JS はサイト B のコンテンツ / storage にアクセスできる([ADR-0008](../adr/0008-separate-site-serving-origin.md)) |
| 外形監視ができない | IAP のプログラマティックアクセス不可の帰結。デプロイ後スモークも不可([ADR-0002](../adr/0002-direct-iap-on-cloud-run.md) / [ADR-0017](../adr/0017-monitoring-without-uptime-checks.md)) |
| 削除の反映に最大 60 秒 | 配信メタキャッシュ(TTL 60s)による。E2E(単一インスタンス)では即時 404 |
| 差し替え中の一時的な混在 | 再デプロイは上書き → stale 削除の順であり、アトミックではない([ADR-0011](../adr/0011-explicit-redeploy.md)) |
| ドメインマッピングは Preview | 本番非推奨・asia-northeast1 で高レイテンシ報告。フォールバック手順は [ADR-0003](../adr/0003-cloud-run-domain-mapping.md) |

## Sources

- [Mapping custom domains(Cloud Run ドメインマッピングは Preview・本番非推奨・一部リージョンで高レイテンシ)](https://docs.cloud.google.com/run/docs/mapping-custom-domains)
- [IAP integration with Cloud Run(Google Cloud Blog, 2026-03-14, GA 発表)](https://cloud.google.com/blog/products/serverless/iap-integration-with-cloud-run)
- [Configure IAP for Cloud Run(LB との同時 IAP 不可、全 ingress パスに適用)](https://docs.cloud.google.com/run/docs/securing/identity-aware-proxy-cloud-run)
- [Enable IAP using a Google-managed OAuth client(組織内ユーザー限定の仕様)](https://docs.cloud.google.com/iap/docs/managed-oauth-client)
- [IAP: Programmatic authentication(Google 管理クライアントではプログラマティックアクセス不可)](https://docs.cloud.google.com/iap/docs/authentication-howto)
- [IAP: Securing your app with signed headers(ES256 / iss / aud 形式 / JWKS)](https://docs.cloud.google.com/iap/docs/signed-headers-howto)
- [Cloud Run quotas(HTTP/1 リクエスト 32 MiB 上限・タイムアウト最大 60 分)](https://docs.cloud.google.com/run/quotas)
- [GCS resumable uploads(セッション URI は保持者が追加認証なしで利用可能)](https://docs.cloud.google.com/storage/docs/resumable-uploads)
- [Cloud Load Balancing pricing(転送ルール $0.025/h — ALB 廃止の削減根拠)](https://cloud.google.com/load-balancing/pricing)
