# ADR-0002: 認証は Cloud Run 直接 IAP

- **ステータス**: 承認済み
- **日付**: 2026-08-01
- **関連**: [ADR-0001](./0001-single-cloud-run-service.md), [ADR-0017](./0017-monitoring-without-uptime-checks.md)

## コンテキスト

要件は「Google Workspace 組織のメンバーだけがアクセスでき、組織外からは一切アクセスできない」こと。認証・認可を altdrop 自身に持たせるか、プラットフォーム側の IAP に委ねるかを決める必要があった。

IAP には 2 つの掛け方がある。LB のバックエンドサービスに対して設定する従来方式と、Cloud Run サービスに直接設定する `iap_enabled` 方式(2025-04 Preview → **2026-03 GA**)。両者の**同時設定は不可**。[ADR-0001](./0001-single-cloud-run-service.md) で LB を廃止したため、実質的に後者しか残らない。

さらに前提として、IAP OAuth Admin API(brand / client の作成)は **2025-01-22 に廃止**され、以後は **Google 管理 OAuth クライアント**が自動的に使われる。これは組織内ユーザーのみアクセス可という要件を**仕様として保証する**一方で、**プログラマティックアクセスは公式に不可**という制約を伴う。

## 決定

Cloud Run 直接 IAP(`iap_enabled = true`)を採用する。OAuth 同意画面・brand・client は一切作らない。

アプリ側の認可判断は `x-goog-iap-jwt-assertion` ヘッダの JWT を JWKS(`https://www.gstatic.com/iap/verify/public_key-jwk`)で **ES256 検証した結果のみ**を使う。`iss` は `https://cloud.google.com/iap`、`aud` は Cloud Run 直接 IAP 形式の `/projects/{PROJECT_NUMBER}/locations/asia-northeast1/services/altdrop`(LB 経由の `backendServices` 形式ではない)。この値はプロジェクト番号を含むため Terraform が組み立て、env `IAP_AUDIENCE` で注入する。`x-goog-authenticated-user-email` は参考情報に留める。

## 検討した代替案

| 代替案 | 却下した理由 |
|---|---|
| LB 経由 IAP(バックエンドサービス IAP) | LB が必要になり [ADR-0001](./0001-single-cloud-run-service.md) の前提を壊す。Cloud Run 側 IAP との同時設定は不可であり、どちらか一方しか選べない |
| 自前の OAuth / OIDC 認証をアプリに実装 | 組織内限定の担保・セッション管理・cookie 保護をすべて自作することになる。IAP は `run.app` デフォルト URL を含む**全 ingress パス**に自動適用されるが、アプリ内認証では直接 URL を塞ぐ仕組みが別途必要になる |
| Cloud Run の IAM invoker(認証済み呼び出し)のみ | ブラウザからの人間のアクセスに向かない。ID トークンを都度付与する必要があり、ダッシュボードを開くという体験が成立しない |
| `x-goog-authenticated-user-email` を認可に使う | 構成によっては偽装リスクがある。署名付き JWT の検証結果だけを信頼する方が安全側 |

## 結果

- 追加コストゼロで組織内限定が成立する。Google 管理クライアントが組織内ユーザーのみという制約を仕様として保証するため、許可リストの運用が不要
- `run.app` デフォルト URL を直接叩かれても IAP が認証を強制する。ingress を絞る設定が不要になった
- OAuth 同意画面・brand・client を管理しなくてよい(Admin API は廃止済みなので、そもそも作れない)
- **受け入れた最大のコスト: プログラマティックアクセスができない**。サービスアカウントの ID トークンで IAP を通過できないため、
  - Cloud Monitoring の **uptime check(外形監視)が使えない**(→ [ADR-0017](./0017-monitoring-without-uptime-checks.md))
  - **デプロイ後の ID トークンスモーク curl ができない**。デプロイ成功の判定は「新リビジョンが Ready」までで、リリース後の一次確認は人間がブラウザで開くしかない
  - E2E 用のサービスアカウント(sa-e2e)という発想自体が成立しない
- dev / prd の GCP プロジェクトは**必ず Workspace 組織配下**に作る必要がある。組織なしでは Google 管理クライアントが使えず、この設計は成立しない
- IAP の IAM リソース(`google_iap_web_cloud_run_service_iam_member`)には project **番号**を渡す必要がある。project_id でも `apply` は通るが実アクセスが拒否される(terraform-provider-google issue #23092)
- ローカル / E2E には IAP が存在しないため、`AUTH_MODE=emulate` + `x-dev-user` ヘッダという**本番と異なる認証パス**を持つことになった。`NODE_ENV=production` で emulate 起動は env パース時に即エラー(フェイルクローズ)として分離しているが、認証まわりのコードパスが 2 本ある事実は残る
