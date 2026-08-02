# altdrop インフラ設計(Terraform + GCP)

最終更新: 2026-08-01 / ステータス: 承認済み設計

単一 Cloud Run サービス `altdrop` + IAP 直接統合 + ドメインマッピング(Preview)構成。**外部 ALB は廃止**(経緯とフォールバックは [overview.md](./overview.md) §2)。リージョンは **asia-northeast1**、環境は dev / prd で**別 GCP プロジェクト**。

---

## 1. 検証済みの前提事実(2026-08 時点)

| 項目 | 確認結果 |
|---|---|
| Cloud Run 直接 IAP(`iap_enabled`) | 2025-04 Preview → **2026-03 GA**。LB 不要・追加コストなし |
| 適用範囲 | **全 ingress パスに適用**(`run.app` デフォルト URL・ドメインマッピング経由の両方)。直接 URL を叩かれても IAP が認証を強制 |
| 制約 | LB 側 IAP と Cloud Run 側 IAP の**同時設定は不可**(本設計は Cloud Run 側のみで該当なし) |
| Terraform | `google_cloud_run_v2_service` の `iap_enabled` は GA 版 hashicorp/google プロバイダで利用可(導入時に CHANGELOG で下限バージョンを確認して固定) |
| OAuth | IAP OAuth Admin API(brand/client 作成)は 2025-01-22 廃止 → **Google 管理 OAuth クライアント**を自動使用。仕様として**組織内ユーザーのみアクセス可**(Workspace 組織限定要件に合致)。ただし**プログラマティックアクセスは不可**(sa-e2e・ID トークンスモークは設計に含めない) |
| IAP JWT `aud` | 直接 IAP は `/projects/{PROJECT_NUMBER}/locations/asia-northeast1/services/altdrop` 形式 |
| ドメインマッピング | **Preview のまま**(本番非推奨・一部リージョンで高レイテンシ報告 — asia-northeast1 を含む)。ユーザーがリスク受容の上で採用(§4) |
| Cloud CDN | IAP 保護対象と併用不可(本設計は LB なしのため該当なし) |

---

## 2. terraform/ ディレクトリ構成と state 管理

```
terraform/
├── bootstrap/                  # 初回のみ・ローカル state(tfstate バケットの鶏卵解決)
│   ├── main.tf                 # tfstate バケット、最低限の API 有効化
│   └── README.md
├── modules/
│   ├── project-services/       # API 有効化
│   ├── storage/                # sites バケット(ライフサイクル / CORS)+ IAM
│   ├── artifact-registry/      # Docker リポジトリ + cleanup policy
│   ├── service-accounts/       # sa-server / sa-batch / sa-scheduler / sa-deploy / sa-terraform
│   ├── run-service/            # Cloud Run v2 service `altdrop`
│   ├── run-job/                # Cloud Run v2 job `altdrop-batch`
│   ├── scheduler/              # Cloud Scheduler(JST 日次)
│   ├── iap/                    # IAP 直接統合の IAM 一式
│   ├── domain-mapping/         # Cloud Run ドメインマッピング(Preview)
│   ├── monitoring/             # アラートポリシー + 通知チャネル
│   └── wif/                    # Workload Identity Federation(SA impersonation)
└── environments/
    ├── dev/
    │   ├── backend.tf          # GCS バックエンド(dev プロジェクト内 altdrop-dev-tfstate)
    │   ├── providers.tf        # region = asia-northeast1
    │   ├── main.tf             # モジュール呼び出し
    │   ├── variables.tf / outputs.tf
    │   └── terraform.tfvars    # project_id, project_number, domain, iap_members 等(gitignore)
    ├── prd/                   # dev と同一構成・tfvars のみ差分
    └── sandbox/               # 任意・ローカル限定(ディレクトリごと gitignore)
```

- **state**: 各環境プロジェクト内 `altdrop-{env}-tfstate`(versioning 有効、`public_access_prevention = "enforced"`)。環境間で完全分離(workspace 不使用)
- dev / prd の差分は tfvars のみ。モジュールに環境分岐ロジックを持ち込まない
- **検証用の使い捨て環境は `env = "sandbox"` を使う**。`env` は `altdrop-{env}-tfstate` と
  `altdrop-{env}-sites` の名前を決めるが、**GCS のバケット名はグローバル一意**なので、
  検証で `dev` を使い回すとその名前を恒久的に占有し、本物の dev が自分の名前を作れなくなる
  ([ADR-0021](../adr/0021-sandbox-environment-naming.md))
- プロバイダ: `hashicorp/google` を `~>` で固定(`iap_enabled` 対応バージョン以上)。`required_version` も固定
- **`.terraform.lock.hcl` はコミットする**(CI が毎回 `terraform init` するため、plan と apply で別バージョンが引かれるのを防ぐ)。`terraform providers lock -platform=linux_amd64 -platform=darwin_arm64` で CI 用ハッシュも含めること
- dev / prd の実体は `modules/env-stack` に集約し、各環境は backend / providers / stack 呼び出しのみを持つ(完全複製による環境乖離の防止)

## 3. モジュール別 主要 Terraform リソース

### modules/project-services
- `google_project_service`: run, iap, storage, artifactregistry, cloudscheduler, iamcredentials, sts, monitoring, logging, cloudresourcemanager(※compute は不要 — ALB 廃止)

### modules/storage
- `google_storage_bucket`(`altdrop-{env}-sites`): uniform bucket-level access、`public_access_prevention = "enforced"`、versioning 無効、Standard。ライフサイクル / CORS は §5
- `google_storage_bucket_iam_member`(sa-server / sa-batch へバケット単位付与)

### modules/artifact-registry
- `google_artifact_registry_repository`(format=DOCKER、asia-northeast1、リポジトリ名 `altdrop`)
- `cleanup_policies`: 最新 N 世代 keep + SHA タグ 90 日保持(ロールバック用に旧イメージを残す)

### modules/service-accounts
- `google_service_account` ×5(sa-server / sa-batch / sa-scheduler / sa-deploy / sa-terraform)

### modules/run-service(§6 に詳細)
- `google_cloud_run_v2_service`(`altdrop`)

### modules/run-job
- `google_cloud_run_v2_job`(`altdrop-batch`): `timeout = "1800s"`、`max_retries = 1`、`lifecycle { ignore_changes = [template[0].template[0].containers[0].image] }`(**job 側の ignore_changes も必須**)

### modules/scheduler
- `google_cloud_scheduler_job`: `schedule = "0 4 * * *"`、`time_zone = "Asia/Tokyo"`、`http_target` で `https://run.googleapis.com/v2/.../jobs/altdrop-batch:run`、**`oauth_token`**(Google API 呼び出しのため OIDC ではない)、`retry_config { retry_count = 3 }`
- `google_cloud_run_v2_job_iam_member`(sa-scheduler へ **Job 単位**の `roles/run.invoker`)

### modules/iap(§7 に詳細)
### modules/domain-mapping(§4 に詳細)
### modules/monitoring(§8 に詳細)
### modules/wif(§9 に詳細)

### bootstrap(ローカル state)
- `google_storage_bucket`(`altdrop-{env}-tfstate`)+ 最低限の `google_project_service`

---

## 4. 独自ドメイン: Cloud Run ドメインマッピング(Preview)

> 判断の経緯: [ADR-0003](../adr/0003-cloud-run-domain-mapping.md)

### 4.1 採用とリスク(ユーザー決定済み)

公式ドキュメントはドメインマッピングを **Preview** とし「本番ワークロードには非推奨」と明記、**一部リージョン(asia-northeast1 を含む)で高レイテンシ**の報告がある。さらに**直接 IAP との併用は公式に検証記述がない**。ユーザーはこれらを承知の上で採用を決定した。対応:

- (a) 本節にリスクを明記(この表)
- (b) bootstrap 手順(§10)に「**マッピングドメイン経由で IAP サインインが完走することの検証**」と「応答性能確認」を必須ステップとして組み込む
- (c) フォールバック: ①問題発生時は当面 `run.app` デフォルト URL を正 URL とする(直接 IAP は run.app にも適用されるため機能同一)→ ②恒久対応が必要なら**外部 ALB(serverless NEG)を追加**(単一サービスなので URL マップは default 1 本。IAP は Cloud Run 側のまま)

### 4.2 前提: ドメイン所有権確認(Search Console)

ドメインマッピング作成には、**マッピングを作成するアカウント(= sa-terraform)がドメインの確認済み所有者**である必要がある:

1. [Google Search Console](https://search.google.com/search-console) でベースドメインの所有権を確認(TXT レコード方式)
2. Search Console の「設定 → ユーザーと権限」で **sa-terraform のメールアドレスを所有者として追加**(`gcloud domains list-user-verified` で確認可能)

### 4.3 Terraform 実装

```hcl
# 2 つのドメインを同じサービスにマッピングする(ダッシュボード / サイト配信)。
# アプリは Host ヘッダで振り分ける — application.md §8。
resource "google_cloud_run_domain_mapping" "altdrop" {
  for_each = toset([var.domain, var.sites_domain])

  name     = each.value            # 例: altdrop.example.com / altdrop-sites.example.com
  location = "asia-northeast1"
  metadata { namespace = var.project_id }
  spec { route_name = google_cloud_run_v2_service.altdrop.name }
}
# 出力される resource_records(CNAME: ghs.googlehosted.com)を DNS に登録する
# Cloud DNS 管理ならば google_dns_record_set を count で併設、社外管理なら output して手動登録
```

証明書は Google 管理(自動発行・無料)。DNS 反映 + 証明書プロビジョニングに最大 24h 程度かかりうる。

---

## 5. GCS(バケット設計)

### altdrop-{env}-sites

```hcl
resource "google_storage_bucket" "sites" {
  name                        = "altdrop-${var.env}-sites"
  location                    = "asia-northeast1"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  # staging/ の自動削除(中断アップロード + セッション URI 漏えい緩和)
  lifecycle_rule {
    condition { age = 1, matches_prefix = ["staging/"] }
    action    { type = "Delete" }
  }

  # 本番のブラウザ → GCS resumable 直 PUT 用 CORS(セッション開始時 origin 指定のフォールバック)
  cors {
    origin          = ["https://${var.domain}"]   # アップロードはダッシュボード側からのみ
    method          = ["PUT", "OPTIONS"]
    response_header = ["Content-Range", "Content-Type", "x-goog-resumable", "Range"]
    max_age_seconds = 3600
  }
}
```

- プレフィックス構成(`sites/` `meta/` `staging/`)とメタデータキーは [application.md](./application.md) §5 が正
- **Custom-Time ライフサイクルによる削除セーフティネットは不採用**(期限延長機能と矛盾しデータ消失級 — レビュー指摘 4-3)。代替は batch 失敗アラート(§8)

### altdrop-{env}-tfstate

versioning 有効、`public_access_prevention = "enforced"`(bootstrap で作成)。

---

## 6. Cloud Run service `altdrop`(modules/run-service)

単一サービスに旧 api 相当のリソース設定を適用する:

```hcl
resource "google_cloud_run_v2_service" "altdrop" {
  name        = "altdrop"
  location    = "asia-northeast1"
  ingress     = "INGRESS_TRAFFIC_ALL"     # LB なし構成。IAP が全 ingress で認証を強制するため安全
  iap_enabled = true

  template {
    service_account                  = var.sa_server_email
    max_instance_request_concurrency = 16          # zip 展開(セマフォ 2 件)と両立する値
    timeout                          = "900s"      # finalize 15 分(Cloud Run 上限 60 分以内)
    containers {
      image = var.image              # 初回はプレースホルダ(§10)。以降 CI が差し替え
      ports { container_port = 8787 }
      resources { limits = { cpu = "2", memory = "2Gi" } }   # /tmp はメモリバック(zip 上限 100 MiB のため 2Gi で十分)

      env { name = "GCS_BUCKET",    value = "altdrop-${var.env}-sites" }
      env { name = "IAP_AUDIENCE",  value = "/projects/${var.project_number}/locations/asia-northeast1/services/altdrop" }
      env { name = "ADMIN_EMAILS",  value = var.admin_emails }
      env { name = "PUBLIC_ORIGIN", value = "https://${var.domain}" }        # ダッシュボード
      env { name = "SITES_ORIGIN",  value = "https://${var.sites_domain}" }  # サイト配信(別オリジン)
      # AUTH_MODE / DEV_USER_EMAIL / STORAGE_EMULATOR_HOST は本番では設定しない

      startup_probe  { http_get { path = "/healthz", port = 8787 } }
      liveness_probe { http_get { path = "/healthz", port = 8787 } }
    }
    scaling { min_instance_count = 0, max_instance_count = 5 }
  }

  lifecycle { ignore_changes = [template[0].containers[0].image] }  # image は CI 管理
}
```

- `/healthz` は **Cloud Run probe 専用**(プローブは ingress 非経由のため IAP の影響を受けない)。アプリレベル確認は `/api/healthz`(IAP 越し・ブラウザ / ログベース)
- env 一覧は [application.md](./application.md) §9.3 と 1:1 対応(`IAP_AUDIENCE` はプロジェクト番号を含むため Terraform で組み立てるのが唯一自然な場所)

---

## 7. IAP 直接統合(modules/iap)

> 判断の経緯: [ADR-0002](../adr/0002-direct-iap-on-cloud-run.md)

```hcl
# IAP サービスエージェント生成(コンソール有効化時は自動だが Terraform では明示)
resource "google_project_service_identity" "iap" {
  provider = google-beta            # service_identity は beta 扱いのまま
  service  = "iap.googleapis.com"
}

# IAP サービスエージェントに invoker 付与
resource "google_cloud_run_v2_service_iam_member" "iap_invoker" {
  name   = "altdrop"
  role   = "roles/run.invoker"
  member = "serviceAccount:service-${var.project_number}@gcp-sa-iap.iam.gserviceaccount.com"
}

# アクセス許可(本番は domain: 1 件で Workspace 組織全員)
resource "google_iap_web_cloud_run_service_iam_member" "access" {
  for_each = toset(var.iap_members)          # 例: ["domain:example.com"]

  project                = var.project_number   # ★プロジェクト「番号」必須(provider issue #23092)
  location               = "asia-northeast1"
  cloud_run_service_name = "altdrop"
  role                   = "roles/iap.httpsResourceAccessor"
  member                 = each.value
}
```

注意点:
1. `google_iap_web_cloud_run_service_iam_member` の `project` は**プロジェクト番号**を渡す(project_id だと apply は通るが実アクセスが拒否される既知事象)
2. **dev / prd プロジェクトは必ず Workspace 組織配下に作る(MUST)**。組織なしでは Google 管理 OAuth クライアントが存在せず、**IAP がまったく機能しない**。2026-08-02 に実測で確認済み:

   | 段階 | 結果 |
   |---|---|
   | `terraform apply` | 成功する(`iap_enabled = true` も通り Cloud Run は `Ready`) |
   | 実リクエスト | **HTTP 502** `Empty Google Account OAuth client ID(s)/secret(s).` |
   | `gcloud iap oauth-brands list` | `INVALID_ARGUMENT: Project must belong to an organization.` |

   apply が通ってしまうため、失敗はリクエストが来て初めて表面化する。**Terraform でも gcloud でも埋められない**(OAuth ブランド作成が組織必須、かつ Cloud Run 直接 IAP にカスタムクライアントを紐づける口が無い — `google_cloud_run_v2_service` の IAP 属性は `iap_enabled` のみ、`google_iap_settings` の `name` は Cloud Run リソース形式を受け付けない)。カスタム OAuth クライアントは LB + backend service 経路専用の機能である。

   なお組織があっても `domain:` メンバーが書けるかは別問題で、組織のない環境で機構だけ検証する場合は `iap_members` に `user:` を列挙する([ADR-0020](../adr/0020-iap-members-instead-of-workspace-domain.md))— ただし上記のとおり IAP 自体が動かないため、その検証は成立しない
3. OAuth 同意画面・brand・client は**一切作らない**(Admin API 廃止済み。Google 管理クライアントが組織内限定を保証)
4. **プログラマティックアクセス(SA の ID トークンで IAP 通過)は不可** — sa-e2e・デプロイ後 ID トークンスモーク・uptime check は設計に含めない。デプロイ検証はリビジョン Ready 待ち + Monitoring(§8)

---

## 8. 監視・アラート(modules/monitoring)

> 判断の経緯: [ADR-0017](../adr/0017-monitoring-without-uptime-checks.md)

全アラートポリシーは Slack 通知チャネルに紐づくため、`slack_channel_name = ""` の環境では
**monitoring モジュールごと作成しない**(`count = 0`)。通知先の無いポリシーだけが残る状態を
避けるためで、`slack_channel_name` に default を置かないことで opt-out は必ず明示になる。
使い捨ての検証環境([ADR-0021](../adr/0021-sandbox-environment-naming.md))を想定した逃げ道であり、
dev / prd では必ず実チャネルを設定すること。

| アラート | 条件 | 意図 |
|---|---|---|
| **batch 実行失敗** | `run.googleapis.com/job/completed_execution_count`(result=failed)> 0 | 期限切れ削除の唯一の防衛線(Custom-Time 不採用の代替)。**最重要** |
| 5xx 率 | service `altdrop` の 5xx レスポンス比率 > 5%(5 分) | 障害検知(IAP 下では外形監視不可のためメトリクスベース) |
| レイテンシ | p95 > 5s(10 分。finalize の長時間処理はパスで除外検討) | ドメインマッピングのレイテンシ劣化検知を兼ねる |
| 通知チャネル | `google_monitoring_notification_channel`(**type = "slack"**、labels.channel_name は tfvars で指定、例: `#altdrop-alerts`) | **初回のみ Cloud Monitoring コンソールで Slack ワークスペース連携(OAuth)が必要**(環境プロジェクトごと)。連携完了後に Terraform でチャネル・アラートを管理 |

リソース: `google_monitoring_alert_policy` ×3 + `google_monitoring_notification_channel`。

監査ログ: server が削除 / 延長時に `siteId`・`userEmail`・`action` を含む構造化ログを出力([application.md](./application.md) §3.5)。Cloud Logging のログベースで「誰がいつ削除 / 延長したか」を追跡できる。

---

## 9. サービスアカウントと最小権限 / WIF

### SA 最小権限表(プロジェクトレベル付与は避け、可能な限りリソース単位)

| SA | ロール | 付与先 | 用途 |
|---|---|---|---|
| `sa-server`(service 実行) | `roles/storage.objectAdmin` | sites バケット | 作成 / 取得 / 一覧 / 削除 / メタデータ更新 |
| `sa-batch`(job 実行) | `roles/storage.objectAdmin` | sites バケット | 一覧 + 削除(導入時に `objectUser` へ縮小可能か検証) |
| `sa-scheduler` | `roles/run.invoker` | job `altdrop-batch`(単位) | Scheduler からの jobs:run |
| `sa-deploy`(CI デプロイ) | `roles/run.developer`(project)/ `roles/iam.serviceAccountUser`(sa-server・sa-batch に対して)/ `roles/artifactregistry.writer`(リポジトリ単位) | – | イメージ push + リビジョン更新のみ |
| `sa-terraform` | `roles/run.admin`, `roles/storage.admin`, `roles/iap.admin`, `roles/iam.serviceAccountAdmin`, `roles/resourcemanager.projectIamAdmin`, `roles/cloudscheduler.admin`, `roles/artifactregistry.admin`, `roles/monitoring.admin`, `roles/iam.workloadIdentityPoolAdmin`, `roles/serviceusage.serviceUsageAdmin` + tfstate バケット `roles/storage.objectAdmin` | project | terraform plan / apply |
| IAP サービスエージェント | `roles/run.invoker` | service `altdrop` | IAP → Cloud Run 転送 |

### WIF(GitHub OIDC、**SA impersonation 方式**で統一)

- `google_iam_workload_identity_pool` + `..._provider`(issuer: `https://token.actions.githubusercontent.com`)を各環境プロジェクトに作成
- `attribute_condition = "assertion.repository == \"<org>/altdrop\""`(必須。自リポジトリ限定)
- `google_service_account_iam_member` で principalSet に `roles/iam.workloadIdentityUser` を付与(sa-deploy / sa-terraform)
- GitHub Actions 側は `google-github-actions/auth@v3` に `workload_identity_provider` + `service_account` を渡す(Docker login 用 `token_format: access_token` が確実に取れる)
- **ブランチ→環境の強制は WIF の ref 条件ではなく GitHub Environments(deployment branch 制限 + prd の required reviewers)で担保**する(PR イベントの ref `refs/pull/N/merge` と ref 条件が両立しないため — レビュー指摘 5-2。prd の terraform plan は昇格 PR 時のみ実行: [cicd.md](./cicd.md) §3)

---

## 10. bootstrap 手順(初回構築、番号付き)

前提: dev / prd の GCP プロジェクトを **Workspace 組織配下**に作成済み、billing 紐付け済み。組織配下でない場合は `iap_members` の扱いが変わる([ADR-0020](../adr/0020-iap-members-instead-of-workspace-domain.md))。

1. **terraform/bootstrap をローカル state で apply**(環境ごと): `altdrop-{env}-tfstate` バケットと最低限の API を作成
2. **ドメイン所有権確認**: Search Console でベースドメインを TXT レコードで確認 → **sa-terraform を確認済み所有者に追加**(§4.2。sa-terraform は先に手動作成するか、この手順を 4 の後に回して 2 段階 apply でもよい)
3. `terraform/environments/{env}` の `backend.tf` を tfstate バケットに向け、`terraform init`
4. **`terraform apply`(1 回目)**: 全リソース作成。Cloud Run service / job は**プレースホルダイメージ**(`us-docker.pkg.dev/cloudrun/container/hello`)で作成される(`ignore_changes[image]` を service / job 両方に設定済みのため、以後 Terraform はイメージに触れない)。**注意**: monitoring の Slack 通知チャネルは、事前に Cloud Monitoring コンソールで Slack ワークスペース連携(OAuth、環境プロジェクトごと初回のみ)を済ませておくこと。未連携の場合はチャネル作成が失敗するため、連携後に再 apply する
5. **DNS 登録**: domain-mapping の `resource_records` 出力(CNAME `ghs.googlehosted.com`)を **2 ドメイン分**(`domain` / `sites_domain`)DNS に登録。証明書プロビジョニング完了(両マッピングのステータスが Ready)まで待つ。所有権確認(§4.2)は共通のベースドメインに対して 1 回で足りる
6. **GitHub 設定**: Environments(dev / prd / prd-plan)に `GCP_PROJECT_ID` / `GCP_REGION` / `WIF_PROVIDER` / `DEPLOY_SA` / `TERRAFORM_SA` を登録([cicd.md](./cicd.md) §4)
7. **初回 deploy.yml 実行**(main へ push または手動 dispatch): server / batch イメージを build & push し、service / job のイメージを差し替え(鶏卵問題の解決 — レビュー指摘 5-4)
8. **★IAP サインイン検証(必須)**: ブラウザで `https://altdrop.<domain>/` を開き、**マッピングドメイン経由で IAP の Google サインインが完走してダッシュボードが表示される**ことを確認(Preview のドメインマッピング × 直接 IAP の組合せは公式未検証のため、この確認が採用可否の最終ゲート)。あわせて `run.app` URL でも IAP が強制されることを確認
9. **応答性能確認**: マッピングドメイン経由の TTFB を数回計測し、`run.app` 直と比べて許容範囲(目安 +200ms 以内)であることを確認
10. 8 or 9 で問題が出た場合の**フォールバック**: 当面 `run.app` URL を正 URL として運用(`PUBLIC_ORIGIN` と バケット CORS の origin を run.app URL に変更)→ 恒久対応が必要なら外部 ALB(serverless NEG)を追加
11. 動作確認: アップロード → `/s/{siteId}/` 配信 → 延長 → 削除 → 翌日 batch 実行ログとアラートポリシーの動作を確認

---

## 11. コスト概算(月額)

ALB 廃止により固定費がゼロになった。詳細は [overview.md](./overview.md) §6。

| 項目 | dev | prd |
|---|---|---|
| Cloud Run(service + job) | $0〜1 | $0〜3 |
| GCS(50GB) | $1.2 | $1.2 |
| Artifact Registry | $0.5 | $0.5 |
| IAP / ドメインマッピング / Scheduler / Monitoring | $0 | $0 |
| **合計** | **約 $2** | **約 $2〜5**(総計 約 $4〜7/月) |

---

## Sources

- [Mapping custom domains(ドメインマッピングは Preview・本番非推奨・一部リージョンで高レイテンシ)](https://docs.cloud.google.com/run/docs/mapping-custom-domains)
- [IAP integration with Cloud Run(Google Cloud Blog, 2026-03-14, GA 発表)](https://cloud.google.com/blog/products/serverless/iap-integration-with-cloud-run)
- [Configure IAP for Cloud Run(全 ingress 適用・LB との同時 IAP 不可)](https://docs.cloud.google.com/run/docs/securing/identity-aware-proxy-cloud-run)
- [IAP release notes](https://docs.cloud.google.com/iap/docs/release-notes)
- [Enable IAP using a Google-managed OAuth client(組織内限定の仕様)](https://docs.cloud.google.com/iap/docs/managed-oauth-client)
- [IAP: Programmatic authentication(Google 管理クライアントでは不可)](https://docs.cloud.google.com/iap/docs/authentication-howto)
- [Migrate from the IAP OAuth Admin API(brand/client API 2025-01-22 廃止)](https://docs.cloud.google.com/iap/docs/deprecations/migrate-oauth-client)
- [terraform-provider-google: cloud_run_v2_service(iap_enabled / ingress)](https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/cloud_run_v2_service)
- [terraform-provider-google issue #23092(IAP IAM はプロジェクト番号)](https://github.com/hashicorp/terraform-provider-google/issues/23092)
- [Execute Cloud Run jobs on a schedule(OAuth トークン + run.invoker)](https://docs.cloud.google.com/run/docs/execute/jobs-on-schedule)
- [IAP signed-headers-howto(直接 IAP の aud 形式)](https://docs.cloud.google.com/iap/docs/signed-headers-howto)
