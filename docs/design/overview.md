# altdrop 設計概要(Overview)

最終更新: 2026-08-01 / ステータス: 承認済み設計

**altdrop** は組織内向けの静的サイト即席ホスティング(Cloudflare Drop の代替)。フォルダまたは zip をブラウザにドラッグ&ドロップすると、GCS に展開保存され、IAP で保護された URL で即座に組織内へ公開される。

本ドキュメントはアーキテクチャ設計の入口として、目的・決定事項・アーキテクチャ・データ / セキュリティ / 運用モデルを示す。実装レベルの詳細は以下に分かれている。

| ドキュメント | 内容 |
|---|---|
| [docs/design/application.md](./application.md) | モノレポ構成 / server 全仕様(ルート・アップロード・zip 展開・配信)/ batch / ローカル開発 / テスト方針 |
| [docs/design/infrastructure.md](./infrastructure.md) | Terraform 構成 / IAP / ドメインマッピング / GCS / SA・IAM / WIF / 監視 / bootstrap 手順 |
| [docs/design/cicd.md](./cicd.md) | GitHub Actions / GitLab Flow / E2E / Claude Code Harness / ロールバック |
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

- フォルダ / zip をブラウザにドラッグ&ドロップすると、GCS に展開保存され `https://altdrop-sites.<domain>/s/{siteId}/` で即座に組織内公開される(ダッシュボードは `https://altdrop.<domain>`。配信を別オリジンにする理由は application.md §8)
- ダッシュボードで一覧(**自分のサイトのみ**。全サイト一覧は `ADMIN_EMAILS` の管理者のみ)・期限延長・即時削除・**再デプロイ(URL 維持で中身差し替え)**ができる。期限はデフォルト 30 日、延長上限は now+90 日
- 全体を IAP(Google Workspace)で保護。組織外からは一切アクセス不可

## 2. アーキテクチャ簡素化の経緯(重要)

初期設計は「外部 ALB + Cloud Run 2 サービス(web=Next.js / api=Hono)」構成だったが、以下の判断で**単一 Cloud Run サービス構成へ簡素化することをユーザーが決定**した。

1. **IAP の Cloud Run 直接統合が GA(2026-03)** になり、「IAP のために LB が必須」という前提が消えた
2. ダッシュボードは完全クライアントサイドレンダリングであり、Next.js(SSR)は過剰。**Vite + React SPA を Hono が静的配信**すれば 1 サービスで完結し、パスルーティングのための LB も不要になる
3. ALB 廃止で固定費(転送ルール約 $18.25/月/環境 × 2 環境 = 約 $36.5/月)がゼロになり、月額コストがほぼゼロになる
4. 独自ドメインは **Cloud Run ドメインマッピング(Preview)** で付与する。Preview 機能のリスク(下記 §2.1)は**ユーザーが承知の上で受容**

### 2.1 ドメインマッピング(Preview)のリスク受容

| リスク | 内容 | 対応 |
|---|---|---|
| Preview ステータス | 公式ドキュメントが「本番ワークロードには非推奨」と明記。GA 時期未定 | 組織内ツールであり許容。問題発生時のフォールバックを設計に組み込む(下記) |
| レイテンシ | 一部リージョン(**asia-northeast1 を含む**)で高レイテンシの報告あり | bootstrap 手順に「マッピングドメイン経由での応答性能確認」を含める |
| 直接 IAP との併用 | ドメインマッピング + Cloud Run 直接 IAP の組合せは公式に検証記述がない | bootstrap 手順に「**マッピングドメイン経由で IAP サインインが完走することの検証**」ステップを必須で含める(infrastructure.md §9) |

**フォールバック(段階的)**:
1. マッピングドメインで問題が出たら、当面は `https://altdrop-xxxx.a.run.app`(デフォルト URL)を正 URL として利用する(直接 IAP は run.app URL にも適用されるため機能は同一。URL の見た目だけ劣化)
2. 恒久対応が必要になったら**外部 ALB(serverless NEG)を追加**する(単一サービスなので URL マップは default 1 本、IAP は Cloud Run 側のまま。旧設計の LB モジュールを流用可能)

## 3. 確定済み決定事項一覧(理由付き)

| # | 決定 | 内容 | 理由 |
|---|---|---|---|
| 1 | サービス構成 | **単一 Cloud Run サービス `altdrop`**(Hono)が「ダッシュボード SPA 静的配信 + `/api/*` 管理 API(Hono RPC)+ `/s/{siteId}/*` サイト配信」の全てを担う | IAP 直接統合 GA により LB 不要。パス分岐もアプリ内で完結。構成・コスト・運用の全面簡素化(§2) |
| 2 | フロントエンド | Next.js 不採用。**Vite + React SPA を `apps/server` パッケージ内に同居**させ、`vite build` → `dist/public` を Hono の `serveStatic` で配信 | ダッシュボードは完全 CSR で SSR 不要。同一パッケージなので Hono RPC の型共有がビルド境界なしで完結 |
| 3 | 公開方式 | パス方式。ただし**配信は別オリジン** `https://altdrop-sites.<domain>/s/{siteId}/`(ダッシュボードは `https://altdrop.<domain>`) | 同一 Cloud Run サービスに 2 ドメインをマッピングし Host で振り分け。ワイルドカード証明書も ALB も不要のまま、アップロードされた JS をダッシュボード / API からオリジン分離できる。CSP `sandbox` は使わない(PoC で fetch / localStorage / SW が動かないため)— application.md §8 |
| 4 | 独自ドメイン | **Cloud Run ドメインマッピング(Preview)**。ドメイン所有権確認(Search Console)が前提 | LB なしで独自ドメインを付与できる唯一の手段。Preview リスクはユーザーが受容(§2.1)。フォールバックあり |
| 5 | 認証 | 全体 IAP(Google Workspace)。**Cloud Run 直接 IAP(`iap_enabled = true`、2026-03 GA)** | 追加コストなし・`run.app` 直接 URL も自動保護・OAuth クライアント管理が完全に不要(Google 管理クライアントが組織内限定を仕様として保証) |
| 6 | IAP JWT の aud | `/projects/{PROJECT_NUMBER}/locations/asia-northeast1/services/altdrop`(**Cloud Run 直接 IAP 形式**。LB 経由の backendServices 形式ではない)。Terraform が組み立てて env `IAP_AUDIENCE` で注入 | 構成に依存する値をアプリから隔離。形式は公式ドキュメントで検証済み |
| 7 | 認可判断 | IAP JWT(`x-goog-iap-jwt-assertion`)の検証結果のみを使用。`x-goog-authenticated-user-email` は参考情報 | 後者は構成によっては偽装リスクがあるため |
| 8 | データストア | DB なし。GCS の `meta/{siteId}` オブジェクトの custom metadata が真実の源 | 組織内・数百サイト規模に DB は過剰。JSON API の objects.list 1 回(+ページング)で一覧が完成する |
| 9 | メタデータキー | kebab-case の 8 キー(`owner`, `created-at`, `expires-at`, `title`, `size-bytes`, `file-count`, `state`, `schema-version`)。定義は `packages/shared/src/meta-keys.ts` のみ | キー名の不一致は直接バグを生むため、単一の真実に集約 |
| 10 | バケット命名 | `altdrop-{env}-sites`(env: dev / prd / local / e2e)、tfstate は `altdrop-{env}-tfstate` | 環境が名前から即判別できる統一規則 |
| 10a | 一覧の可視範囲 | **一覧は自分のサイトのみ**。scope=all(全サイト一覧)は `ADMIN_EMAILS` のみ。URL を知っていれば閲覧は組織内の誰でも可(IAP 内) | 「誰が何を公開中か」の一覧公開はプライバシー配慮で管理者限定に(ユーザー決定) |
| 10b | 再デプロイ | **明示的な再デプロイ操作**(owner/admin のみ)で siteId(URL)維持のまま中身を差し替え。期限は now+30 日にリセット。**同名フォルダ/zip による自動上書きは不採用**(「同名だが別物」で既存サイトが黙って消える事故を防ぐ。通常アップロードは常に新 siteId) | URL を配り直さずに更新できる。更新意図が明示的で安全 |
| 11 | アップロード | サーバー起点 resumable セッション + ブラウザからセッション URI へ直 PUT(8 MiB チャンク)。**ローカル/E2E は Hono のプロキシルート `/gcs-upload/*`(emulate 時のみ有効)経由が正** | Cloud Run の HTTP/1 32 MiB 制限を回避。署名不要のため fake-gcs-server でもそのまま動く。fake-gcs-server の CORS/preflight 不備が既知のため実ブラウザ直 PUT はローカルでは使わない |
| 12 | セッション URI の扱い | bearer トークン相当: TLS 必須・ログ出力禁止・書込先は `staging/{siteId}/site.zip` 固定・`staging/` は age=1d ライフサイクルで自動削除 | セッション URI は保持者なら誰でも追加認証なしでアップロード可能(GCS 公式)。漏えい時の影響を staging 書込のみに限定 |
| 13 | 認証エミュレーション | `AUTH_MODE=emulate` + `x-dev-user` ヘッダ(素の email)。`NODE_ENV=production` で emulate 起動は即エラー(フェイルクローズ) | 本番コードパスと明確に分離しつつ、E2E のユーザー切替を可能にする |
| 14 | 期限管理 | デフォルト 30 日、延長上限 now+90 日。日次 batch(Cloud Run Jobs + Scheduler、JST 04:00)が削除 | 要件。batch の失敗は Cloud Monitoring アラートで検知(下記「非採用」の Custom-Time 代替) |
| 15 | 環境 | dev / prd で GCP プロジェクト分離。リージョン asia-northeast1 | 要件 |
| 16 | モノレポ | pnpm@11.3.0 + turbo。`apps/server`(Hono + Vite React SPA 同居)/ `apps/batch` / `packages/shared` / `e2e`(すべて pnpm workspace) | packageManager はローカル実測(pnpm 11.3.0)と一致させて固定。e2e を workspace に含める(旧設計の漏れをレビューで是正) |
| 17 | サービスリソース | memory 2Gi / cpu 2 / **concurrency 16** / timeout 900s を単一サービスに適用 | zip 展開(finalize)が最重量処理。展開はプロセス内セマフォで同時 2 件に制限。zip 上限 100 MiB のため 2Gi で十分 |
| 17b | アップロード上限 | zip 100 MiB / 展開後 512 MiB / 5,000 ファイル / 単一ファイル 100 MiB | 通常の静的サイトには十分。動画置き場化などの誤用を抑止(ユーザー決定) |
| 17c | 監視通知先 | Cloud Monitoring アラートは **Slack** チャネルに通知 | ユーザー決定。初回のみコンソールでワークスペース連携が必要(infrastructure.md §8) |
| 17d | Claude Code Action | 認証は **AWS Bedrock**(OIDC + IAM ロール)で Claude Sonnet を利用 | ユーザー決定。ANTHROPIC_API_KEY 不要、Bedrock 課金に統合(cicd.md §1.4) |
| 18 | ブランチ運用 | GitLab Flow: main→dev 自動デプロイ、production→prd 自動デプロイ(昇格 PR 経由) | 要件 |
| 19 | デプロイ分担 | CI はイメージ差し替えのみ。サービス設定(env / CPU / memory / concurrency / timeout)は Terraform 管理(`ignore_changes[image]` を service / job 両方に設定) | 二重管理の防止。初回はプレースホルダイメージで Terraform が作成 |
| 20 | GitHub→GCP 認証 | WIF + **SA impersonation 方式**で統一(`sa-deploy` / `sa-terraform`) | Docker login 用 access_token の取得が確実。方式表記を全文書で統一 |
| 21 | prd の terraform plan | main→production 昇格 PR 時のみ実行 | PR イベントの ref とブランチ制限の両立問題を回避し、運用も簡素になる。ブランチ→環境の強制は GitHub Environments で担保 |
| 22 | ローカル開発 | 標準 Compose 仕様の `compose.yaml`(server + fake-gcs-server)。軽量モードは `pnpm dev`(Vite + Hono)+ fake-gcs コンテナのみ | Apple Container は Compose 未対応のため Container-Compose 経由で利用する旨を README に記載 |
| 23 | 配信キャッシュ | 配信用メタ情報は LRU キャッシュ(TTL 60s)。DELETE 時に同一プロセスのキャッシュを invalidate。**本番マルチインスタンスでは削除後最大 60 秒配信が残存しうる(仕様)** | 配信レイテンシと GCS 読取コストの削減。E2E(単一インスタンス)では削除後即 404 が決定的に成立 |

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
| `apps/server`(Cloud Run service `altdrop`) | ①ダッシュボード SPA の静的配信、②`/api/*` 管理 API(作成 / finalize / 一覧 / 延長 / 削除、Hono RPC 型公開)、③`/s/{siteId}/*` サイト配信(配信オリジンのみ・ETag/304・404.html・410)、④zip 検証・展開(zip slip / zip bomb 対策)、⑤ローカル用 GCS アップロードプロキシ(`/gcs-upload/*`、emulate 時のみ)、⑥削除 / 延長の監査ログ出力 |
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
| zip の扱い | zip slip / シンボリックリンク / 制御文字 / パス長 / エントリ数 / 展開後サイズ / **ヘッダ詐称型 zip bomb**(実 inflate バイト数を計数)を検証し、1 件でも違反すれば全体を拒否 |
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

## 10. 制約・非採用事項一覧

| 非採用 / 制約 | 理由 |
|---|---|
| **Next.js(apps/web)** | ダッシュボードは完全 CSR で SSR 不要。Vite + React SPA を Hono が配信する方が構成・型共有・Docker イメージすべてが簡素 |
| **外部 ALB(serverless NEG / URL マップ)** | IAP 直接統合 GA + 単一サービス化によりパス分岐・IAP の両方で LB が不要に。固定費約 $36.5/月を削減。将来ドメインマッピングが破綻した場合のフォールバックとしてのみ再検討(§2.1) |
| **LB 経由 IAP(バックエンドサービス IAP)** | Cloud Run 直接 IAP を採用(両層同時設定は不可 — 公式検証済み)。OAuth brand/client 管理も不要になる |
| **Custom-Time ライフサイクルによる削除セーフティネット** | 期限延長が `meta/{siteId}` のメタデータしか更新しないため、延長済みサイトの実体が旧期限で消えるデータ消失級の矛盾(レビュー指摘 4-3)。代替は batch 失敗の Monitoring アラート |
| **Firestore / Cloud SQL** | 数百サイト規模のメタデータ管理に DB は過剰。GCS custom metadata + objects.list で十分 |
| **sa-e2e / IAP プログラマティックアクセス / デプロイ後 ID トークンスモーク** | Google 管理 OAuth クライアントではプログラマティック認証が公式に不可(レビュー指摘 1-1 で検証済み)。デプロイ検証はリビジョン Ready 待ち + Monitoring で代替 |
| **Cloud CDN** | IAP 保護対象との併用不可(キャッシュヒットが認証をバイパス) |
| **署名付き URL(V4)アップロード** | ブラウザ再開制御が粗く、ローカル(fake-gcs-server)との相性が悪い。サーバー起点 resumable セッション方式を採用 |
| **カナリア / 段階的リリース** | 組織内ツールかつ dev 環境での事前検証があるため即時 100% 切替。障害影響が大きくなったら再検討 |
| **サイト同士の相互干渉** | 全サイトが配信オリジンを共有するため、サイト A の JS はサイト B のコンテンツ / storage にアクセスできる。組織内の全員が全サイトを URL で閲覧できる前提のため実害小と判断(application.md §8)。完全隔離が必要になったらワイルドカード方式へ移行 |
| **IAP 保護下の外形監視(uptime check)** | プログラマティックアクセス不可と同根で実現不能。ログ / メトリクスベース監視で代替 |

---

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
