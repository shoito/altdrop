# altdrop CI/CD・テスト・開発体験設計

最終更新: 2026-08-01 / ステータス: 承認済み設計

単一 Cloud Run サービス構成(apps/server + apps/batch)。GitLab Flow(main → dev / production → prd)。WIF は **SA impersonation 方式**で統一([infrastructure.md](./infrastructure.md) §9)。

---

## 1. GitHub Actions ワークフロー一覧

| ファイル | トリガー | 役割 |
|---|---|---|
| `ci.yml` | `pull_request` | lint / typecheck / unit / build / E2E(Playwright) |
| `deploy.yml` | `push`(main → dev、production → prd) | イメージ build & push → Cloud Run service / job 更新 |
| `terraform.yml` | `pull_request`(paths: `terraform/**`)/ `push`(main・production、paths: `terraform/**`) | plan(PR)/ apply(push) |
| `claude.yml` | `issue_comment` / `pull_request_review_comment` 等 | `@claude` メンション対応 |
| `claude-review.yml` | `pull_request` | Claude Code Action による自動コードレビュー |
| `rollback.yml` | `workflow_dispatch` | トラフィック切り戻し(§7) |

ci.yml には **docker ビルドジョブ**も含める(`push: false`、scope 分離)。Dockerfile や `turbo prune` の破綻を PR 時点で検出するため — 実際に `pnpm deploy --prd` のタイポがこれの不在で見逃されていた。

共通事項:
- Node は `actions/setup-node`(node-version: 24)、pnpm は **`pnpm/action-setup`**(version はルート `package.json` の `packageManager` から自動解決。corepack 非依存)+ pnpm store キャッシュ
- turbo はリモートキャッシュなしでも `--affected` で PR の変更パッケージのみ実行(`fetch-depth: 0` が必要)
- `concurrency` を deploy 系に設定(`group: deploy-${env}`、`cancel-in-progress: false`)

### 1.1 ci.yml

```yaml
name: CI
on: { pull_request: {} }
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with: { fetch-depth: 0 }          # turbo --affected 用
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v6
        with: { node-version: 24, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm lint
      - run: pnpm turbo run typecheck test build --affected

  e2e:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v6
        with: { node-version: 24, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: docker compose -f compose.e2e.yaml up -d --wait   # fake-gcs-server のみ
      - run: pnpm turbo run build --filter=@altdrop/server
      - run: pnpm --filter @altdrop/e2e exec playwright install --with-deps chromium
      - run: pnpm --filter @altdrop/e2e test:e2e
      - uses: actions/upload-artifact@v4
        if: failure()
        with: { name: playwright-report, path: e2e/playwright-report/ }
```

`test:integration`(testcontainers + fake-gcs-server)は `check` ジョブに含めず、`e2e` ジョブ内で `pnpm turbo run test:integration` として実行してもよい(Docker が使えるランナーが前提のため)。

### 1.2 deploy.yml

```yaml
name: Deploy
on:
  push: { branches: [main, production] }
  workflow_dispatch: {}
permissions: { contents: read, id-token: write }
concurrency:
  group: deploy-${{ github.ref_name == 'production' && 'prd' || 'dev' }}
  cancel-in-progress: false
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: ${{ github.ref_name == 'production' && 'prd' || 'dev' }}
    steps:
      - uses: actions/checkout@v7
      - uses: google-github-actions/auth@v3
        with:
          workload_identity_provider: ${{ vars.WIF_PROVIDER }}
          service_account: ${{ vars.DEPLOY_SA }}          # sa-deploy(impersonation 方式)
          token_format: access_token
      - uses: docker/login-action@v3
        with:
          registry: ${{ vars.GCP_REGION }}-docker.pkg.dev
          username: oauth2accesstoken
          password: ${{ steps.auth.outputs.access_token }}
      - uses: docker/setup-buildx-action@v3
      # server / batch を build & push(tags: <region>-docker.pkg.dev/<project>/altdrop/{server,batch}:<sha>)
      - uses: docker/build-push-action@v6
        with:
          context: .
          file: apps/server/Dockerfile
          push: true
          tags: ${{ vars.GCP_REGION }}-docker.pkg.dev/${{ vars.GCP_PROJECT_ID }}/altdrop/server:${{ github.sha }}
          cache-from: type=gha,scope=server
          cache-to: type=gha,mode=max,scope=server   # batch は scope=batch(スコープを分けないと相互に上書きし合う)
      # (batch も同様に build-push)
      - uses: google-github-actions/deploy-cloudrun@v3     # service 更新
        with:
          service: altdrop
          region: ${{ vars.GCP_REGION }}
          image: ${{ vars.GCP_REGION }}-docker.pkg.dev/${{ vars.GCP_PROJECT_ID }}/altdrop/server:${{ github.sha }}
      - uses: google-github-actions/deploy-cloudrun@v3     # job 更新(`job` 入力は v3 で正式サポート)
        with:
          job: altdrop-batch
          region: ${{ vars.GCP_REGION }}
          image: ${{ vars.GCP_REGION }}-docker.pkg.dev/${{ vars.GCP_PROJECT_ID }}/altdrop/batch:${{ github.sha }}
```

- env・リソース設定は Terraform 管理。**deploy.yml は image 差し替えのみ**(`ignore_changes[image]` と分担 — infrastructure.md §6)
- デプロイ検証: `deploy-cloudrun@v3` が新リビジョンの Ready を待って失敗を検知する(startup probe 不通過なら旧リビジョン稼働のまま失敗)。**IAP はプログラマティックアクセス不可のため、ID トークンによるデプロイ後スモーク curl は行わない**(検証済み制約)。二次検証は Monitoring(5xx 率・batch 失敗)に委ねる

### 1.3 terraform.yml

```yaml
on:
  pull_request: { paths: ['terraform/**'] }
  push: { branches: [main, production], paths: ['terraform/**'] }
```

| 状況 | 実行内容 | environment |
|---|---|---|
| PR(base = main) | `fmt -check` / `validate` / **plan(dev のみ)** → 結果を PR コメント | dev |
| PR(base = production、昇格 PR) | **plan(prd)** → PR コメント | prd-plan |
| push main | apply(dev) | dev |
| push production | apply(prd)(**required reviewers による承認後**) | prd |

- 実行ディレクトリは `terraform/environments/{dev,prd}`(`working-directory` 指定)
- **PR で prd plan を無条件実行しない**(WIF の attribute_condition はリポジトリ一致のみで、ブランチ → 環境の強制は GitHub Environments 側で担保するため、prd の認証情報に触れる機会自体を昇格 PR に限定する — レビュー指摘 5-2 の解決)

### 1.4 claude.yml / claude-review.yml(Claude Code Action × AWS Bedrock)

公式アクション **[anthropics/claude-code-action](https://github.com/anthropics/claude-code-action)**(v1)を **AWS Bedrock 経由の Claude Sonnet** で利用する(`use_bedrock` input + GitHub OIDC は公式ドキュメント記載の構成)。`ANTHROPIC_API_KEY` は不要で、課金は AWS Bedrock に統合される。

**AWS 側の前提(初回のみ)**:

1. Bedrock で Claude モデルへのアクセスを有効化(利用リージョン。クロスリージョン推論を使う場合は対象リージョンすべて)
2. GitHub OIDC IdP を AWS IAM に登録(Provider: `token.actions.githubusercontent.com` / Audience: `sts.amazonaws.com`)
3. Bedrock 呼び出し権限を持つ IAM ロールを作成し、**このリポジトリ限定の trust policy** を設定 → ARN を secret `AWS_ROLE_TO_ASSUME` に登録
4. 3P プロバイダ利用時の公式推奨に従い**カスタム GitHub App** を作成(Contents / Issues / Pull requests: Read & Write)→ `APP_ID` / `APP_PRIVATE_KEY` を secret 登録

**モデル ID**: Bedrock の Claude は `anthropic.` プレフィックス付き(現行 Sonnet のベース ID は `anthropic.claude-sonnet-5`)。クロスリージョン推論プロファイルは地域プレフィックスが付く(例: `us.anthropic.claude-sonnet-*`、東京リージョンなら `apac.` 系)。**実際に使う推論プロファイル ID は Bedrock コンソールで確認して確定する**(以下では `<BEDROCK_MODEL_ID>` と表記)。

```yaml
# claude.yml — @claude メンション対応(Bedrock)
name: Claude
permissions:
  contents: write
  pull-requests: write
  issues: write
  id-token: write        # AWS OIDC に必須
on:
  issue_comment: { types: [created] }
  pull_request_review_comment: { types: [created] }
  issues: { types: [opened, assigned] }
jobs:
  claude:
    if: contains(github.event.comment.body || github.event.issue.body, '@claude')
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with: { fetch-depth: 0 }
      - id: app-token
        uses: actions/create-github-app-token@v2
        with:
          app-id: ${{ secrets.APP_ID }}
          private-key: ${{ secrets.APP_PRIVATE_KEY }}
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: ${{ secrets.AWS_ROLE_TO_ASSUME }}
          aws-region: ${{ vars.BEDROCK_AWS_REGION }}
      - uses: anthropics/claude-code-action@v1
        with:
          github_token: ${{ steps.app-token.outputs.token }}
          use_bedrock: "true"
          claude_args: '--model <BEDROCK_MODEL_ID> --max-turns 10'
```

```yaml
# claude-review.yml — PR 自動レビュー(steps は claude.yml と同一構成 + prompt)
on:
  pull_request: { types: [opened, ready_for_review] }
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      # checkout / app-token / configure-aws-credentials は claude.yml と同じ
      - uses: anthropics/claude-code-action@v1
        with:
          github_token: ${{ steps.app-token.outputs.token }}
          use_bedrock: "true"
          prompt: |
            このPRをレビューしてください。観点: 認可(owner/admin)の破壊、zip 展開の安全対策(zip slip / 上限)の緩和、
            メタデータキー定義(packages/shared)との不整合、IAP 検証のバイパス、配信オリジン分離(Host 振り分け)の弱体化。
            重大な問題のみ指摘し、スタイルの指摘はしない。
          claude_args: '--model <BEDROCK_MODEL_ID> --max-turns 10'
```

- GCP のデプロイ用 WIF とは無関係(この 2 ワークフローは GCP に触れない)
- ブランチ保護の必須チェックには含めない(参考情報の位置づけ)

### 1.5 Renovate

`renovate.json` をルートに配置。方針: minor/patch は自動 PR + CI green で auto-merge 可、major は手動。`google-github-actions/*` と `docker` イメージ(`node:24-slim` / `fsouza/fake-gcs-server`)もグループ化して追従。hono は server 単一パッケージのため旧設計のバージョン一致グループ化は不要になった(構造的に解消)。

---

## 2. GitLab Flow 運用

> 判断の経緯: [ADR-0018](../adr/0018-wif-and-gitlab-flow.md)

```
feature/* ──PR──▶ main(= dev 環境へ自動デプロイ)──昇格PR──▶ production(= prd へ自動デプロイ)
hotfix/*  ──PR──▶ production ──back-merge PR──▶ main
```

| 操作 | 手順 |
|---|---|
| 通常開発 | `feature/*` → PR → CI green + レビュー → squash merge → main push で dev 自動デプロイ |
| リリース(昇格) | **PR 方式**: `gh pr create --base production --head main`(カスタムコマンド `/release`)。差分コミット一覧を本文に自動記載。merge は **merge commit**(squash しない — main と production の履歴対応を保つ)。merge → prd 自動デプロイ(Environment `prd` の required reviewers が最終ゲート) |
| hotfix | production から `hotfix/*` を切る → PR → production merge(prd デプロイ)→ **back-merge PR(production → main)を即座に作成**(dev への取り込み漏れ防止) |
| ブランチ保護 | main: PR 必須 + CI 必須。production: PR 必須 + CI 必須 + 直接 push 禁止(管理者含む) |

### GitHub Environments / シークレット・変数

| Environment | 保護 | vars | secrets |
|---|---|---|---|
| `dev` | なし(deployment branch: main) | `GCP_PROJECT_ID` / `GCP_REGION` / `WIF_PROVIDER` / `DEPLOY_SA` / `TERRAFORM_SA` | – |
| `prd` | **required reviewers** + deployment branch: production | 同上(prd プロジェクトの値) | – |
| `prd-plan` | なし(昇格 PR の plan 専用。ブランチ制限なし) | prd の `GCP_PROJECT_ID` / `GCP_REGION` / `WIF_PROVIDER` / `TERRAFORM_SA` | – |
| (repo レベル) | – | `BEDROCK_AWS_REGION` | `AWS_ROLE_TO_ASSUME` / `APP_ID` / `APP_PRIVATE_KEY`(Claude Code Action 用 — §1.4) |

GCP は WIF、AWS は OIDC のため、クラウドの長期キーシークレットは一切保存しない。

---

## 3. Playwright E2E(e2e/ パッケージ)

### 3.1 構成

- `e2e/` は pnpm workspace メンバー(`@altdrop/e2e`)。`@altdrop/shared` を devDependency に持ち定数(上限値・メタキー)を参照
- 対象はビルド済み server(`node dist/server/index.js`、:8787、SPA も同一プロセス配信)+ fake-gcs-server(`compose.e2e.yaml`)。**Vite dev server は使わない**(本番同等経路)
- アップロードは `/gcs-upload/*` プロキシ経由(`AUTH_MODE=emulate` 時の標準動作 — application.md §4.4)。fake-gcs-server の CORS 不備を回避する確定構成
- 削除 → 即 404 の検証は単一インスタンス + meta-cache invalidate により決定的(application.md §3.6)

```yaml
# compose.e2e.yaml(fake-gcs-server のみ。server はホスト側で起動)
services:
  gcs:
    image: fsouza/fake-gcs-server:latest
    command: >-
      -scheme http -port 4443
      -external-url http://localhost:4443
      -public-host localhost:4443
    ports: ["4443:4443"]
```

### 3.2 IAP エミュレーション(ユーザー切替)

server は `AUTH_MODE=emulate` で **`x-dev-user`**(素の email)を信用する(application.md §3.2 と同一仕様。`x-goog-authenticated-user-email` 形式は使わない)。

```ts
// e2e/helpers/auth.ts
export const asUser = (email: string) => ({
  'x-dev-user': email,
  'x-altdrop-requested': '1',   // CSRF ガード(変更系 API の直叩きに必須)
})
```

```ts
// playwright.config.ts(骨子)
export default defineConfig({
  testDir: './tests',
  use: {
    baseURL: 'http://localhost:8787',
    extraHTTPHeaders: asUser('alice@example.com'),   // 既定ユーザー
    trace: 'retain-on-failure',
  },
  globalSetup: './global-setup.ts',   // fake-gcs に altdrop-e2e-sites バケット作成
  webServer: {
    command: 'pnpm --filter @altdrop/server start',   // ビルド済み dist/server を起動
    url: 'http://localhost:8787/healthz',
    reuseExistingServer: !process.env.CI,
    env: {
      PORT: '8787',
      NODE_ENV: 'test',
      GCS_BUCKET: 'altdrop-e2e-sites',
      STORAGE_EMULATOR_HOST: 'http://localhost:4443',
      AUTH_MODE: 'emulate',
      DEV_USER_EMAIL: 'alice@example.com',
      ADMIN_EMAILS: 'admin@example.com',
      PUBLIC_ORIGIN: 'http://localhost:8787',
      SITES_ORIGIN: 'http://localhost:8788',
      SITES_PORT: '8788',
    },
  },
})
```

### 3.3 主要シナリオ

| # | シナリオ | 検証内容 |
|---|---|---|
| 1 | zip アップロード | ドロップゾーンに fixture zip を投入(`filechooser` / `DataTransfer`)→ 進捗 → 完了 → サイト URL 表示 |
| 2 | 公開確認 | `GET /s/{siteId}/` → 200 + index.html 内容一致。`/s/{siteId}/assets/...` も 200。配信オリジンでのみ 200(ダッシュボードオリジンでは 308)を確認 |
| 3 | 一覧 | alice の一覧には自分のサイトのみ表示され、bob 作成分(APIRequestContext + `asUser('bob@…')` で準備)は**出ない**。admin(`asUser('admin@example.com')`)は「全体」タブで bob の分も見える。非 admin の `scope=all` 直叩きは 403 |
| 4 | 期限延長 | 延長操作 → 一覧の expires-at が +30 日。fake-gcs の API 直読みでメタデータも確認 |
| 5 | 削除 | 削除 → 一覧から消える → `GET /s/{siteId}/` が **即** 404(単一インスタンス + invalidate) |
| 6 | 認可 | bob のヘッダで alice のサイトの PATCH / DELETE → 403(UI 上も操作ボタン非表示) |
| 7 | 異常系 | zip slip fixture(`../` エントリ)→ finalize 4xx とエラー表示。`index.html` なし zip → ドロップ直後に即エラー(アップロード開始前)。`zipBytes > MAX_ZIP_BYTES` の作成要求 → 413 |
| 8 | 再デプロイ | サイト行の「更新」から fixture zip v2 を投入 → **同一 URL** で新内容が配信され、延長済みの expires-at が維持される。bob のヘッダで redeploy API → 403 |
| 9 | 投下物の実例 | HTML 1 枚 / `__MACOSX` 入り zip + 絶対パスのアセット / 中断したアップロードの削除が、実ブラウザで期待どおり動く |

シナリオ 7 の詳細な攻撃パターン網羅は unit テスト側の責務(application.md §11)。E2E は「拒否がユーザーに伝わる」薄い確認に留める。

ローカル実行: `docker compose -f compose.e2e.yaml up -d && pnpm turbo run build --filter=@altdrop/server && pnpm --filter @altdrop/e2e test:e2e`(カスタムコマンド `/e2e` に集約)。

---

## 4. Claude Code 開発環境(Harness)

### 4.1 CLAUDE.md 骨子(リポジトリルート)

```markdown
# altdrop
組織内向け静的サイト即席ホスティング(Cloudflare Drop 代替)。pnpm + turbo モノレポ、単一 Cloud Run サービス。

## コマンド
- pnpm install / pnpm dev(Vite :5173 + Hono :8787。事前に `docker compose up -d gcs`)
- pnpm turbo run lint typecheck test build [--affected]
- E2E: docker compose -f compose.e2e.yaml up -d && pnpm turbo run build --filter=@altdrop/server && pnpm --filter @altdrop/e2e test:e2e
- 単一パッケージ: pnpm --filter @altdrop/server test

## アーキテクチャ(要点)
- DB なし。メタデータは GCS `meta/{siteId}` の custom metadata(kebab-case: owner / created-at /
  expires-at / title / size-bytes / file-count / state / schema-version)。定義は packages/shared/src/meta-keys.ts が単一の真実
- apps/server = Hono + Vite React SPA 同居(:8787)。/api(RPC)・/s/{siteId}/*(配信)・SPA
- 認証は IAP(Cloud Run 直接統合)。AUTH_MODE=emulate + x-dev-user はローカル/E2E 専用
  (NODE_ENV=production では起動エラー)。認可判断は JWT 検証結果のみ
- siteId は ^[a-z0-9]{20}$。/s/* は SITES_ORIGIN の Host でのみ配信(ダッシュボードオリジンでは 308)。CSP sandbox は使わない
- apps/batch: 期限切れサイトの日次削除(Cloud Run Jobs + Scheduler)

## 規約
- API 型は Hono RPC(AppType)。手書き fetch 禁止。変更系は x-altdrop-requested ヘッダ必須
- 共有定数・スキーマは packages/shared のみ。循環依存禁止
- コメント・コミットメッセージは英語
- zip 展開に触れる変更は必ず lib/extract.ts の検証パイプラインを通し、攻撃系 unit テストを更新すること

## 禁止事項
- terraform apply / gcloud の変更系コマンドをローカルから実行しない(CI 経由のみ)
- production ブランチへの直接 push 禁止(昇格は /release の PR 方式)
```

### 4.2 .claude/settings.json(権限案)

```json
{
  "permissions": {
    "allow": [
      "Bash(pnpm install:*)",
      "Bash(pnpm dev:*)",
      "Bash(pnpm turbo run:*)",
      "Bash(pnpm --filter:*)",
      "Bash(pnpm exec playwright:*)",
      "Bash(docker compose:*)",
      "Bash(gh pr view:*)", "Bash(gh pr list:*)", "Bash(gh pr diff:*)",
      "Bash(gh run list:*)", "Bash(gh run view:*)", "Bash(gh run watch:*)",
      "Bash(terraform fmt:*)", "Bash(terraform validate:*)",
      "Bash(gcloud run services list:*)", "Bash(gcloud run revisions list:*)",
      "Bash(gcloud run jobs describe:*)", "Bash(gcloud storage ls:*)"
    ],
    "deny": [
      "Bash(terraform apply:*)", "Bash(terraform destroy:*)",
      "Bash(gcloud run deploy:*)", "Bash(gcloud run services update:*)",
      "Bash(gcloud run jobs update:*)",
      "Bash(gcloud storage rm:*)", "Bash(gsutil rm:*)",
      "Read(./.env*)"
    ]
  }
}
```

### 4.3 カスタムスラッシュコマンド(.claude/commands/)

| コマンド | 内容 |
|---|---|
| `/release` | main と production の差分コミットを要約 → `gh pr create --base production --head main`(昇格 PR。本文に変更サマリ自動記載) |
| `/hotfix <説明>` | production から `hotfix/*` 作成 → 修正 PR + back-merge PR(production → main)作成までガイド・実行 |
| `/e2e [grep]` | compose.e2e.yaml 起動 → server ビルド → Playwright 実行(引数で `--grep` 絞り込み)→ 失敗時 trace の場所を提示 |
| `/check` | `pnpm turbo run lint typecheck test --affected` を実行し、失敗を修正するまでループ |
| `/rollback-guide` | §7 の手順を対話的に案内(`gcloud run revisions list` で候補提示 → rollback.yml の実行コマンド組み立て。実行は人間) |
| `/ci-fail` | 直近の失敗 run を `gh run view --log-failed` で取得し原因分析・修正 |

---

## 5. リリース検証

- デプロイ成功 = `deploy-cloudrun@v3` が新リビジョン Ready を確認(startup probe `/healthz` 通過)
- IAP 保護下では外形監視・プログラマティックスモークが不可のため、デプロイ後の一次確認は**人間がブラウザで** dev / prd を開く。継続監視は Monitoring アラート(5xx 率・レイテンシ・batch 失敗 — infrastructure.md §8)

## 6. デプロイ失敗時(自動セーフティ)

- Cloud Run は startup probe を通らない新リビジョンにトラフィックを流さない → **デプロイ失敗 = 旧リビジョンで稼働継続**。慌てて操作しない
- 対応: 原因修正 PR または revert PR → 再デプロイ。`gh run rerun` は一時要因(レジストリ障害等)のみ

## 7. 即時切り戻し(デプロイ成功後の不具合)

一次対応はトラフィック切替(秒単位):

```bash
gcloud run revisions list --service altdrop --region asia-northeast1
gcloud run services update-traffic altdrop --region asia-northeast1 \
  --to-revisions=altdrop-00042-abc=100
```

これを `rollback.yml`(`workflow_dispatch`、inputs: `environment` / `revision`(省略時は現行の 1 つ前))として実装し、`gh workflow run rollback.yml -f environment=prd -f revision=...` で実行可能にする(Environment `prd` の承認は掛かる)。

二次対応(必須): production に revert PR を出して**コードと稼働リビジョンを一致させる**。revert デプロイ後に `--to-latest` へ戻す(トラフィック固定のまま放置すると以後のデプロイが反映されない)。

batch(Cloud Run Jobs)はトラフィック概念がないため、旧 SHA タグでの update で切り戻す:

```bash
gcloud run jobs update altdrop-batch --region asia-northeast1 \
  --image asia-northeast1-docker.pkg.dev/<project>/altdrop/batch:<old-sha>
```

イメージは commit SHA タグで Artifact Registry に 90 日保持(cleanup policy — infrastructure.md §3)。

段階的リリース(カナリア)は不採用: 組織内ツールかつ dev での事前検証があるため即時 100% 切替(障害影響が大きくなったら再検討)。

---

## Sources

- [anthropics/claude-code-action](https://github.com/anthropics/claude-code-action) / [Claude Code GitHub Actions docs(Bedrock 構成の出典)](https://code.claude.com/docs/en/github-actions)
- [aws-actions/configure-aws-credentials](https://github.com/aws-actions/configure-aws-credentials) / [actions/create-github-app-token](https://github.com/actions/create-github-app-token)
- [Turborepo: Constructing CI(--affected)](https://turborepo.dev/docs/crafting-your-repository/constructing-ci)
- [google-github-actions/deploy-cloudrun(v3、`job` 入力)](https://github.com/google-github-actions/deploy-cloudrun) / [google-github-actions/auth](https://github.com/google-github-actions/auth)
- [Playwright: Web server](https://playwright.dev/docs/test-webserver)
- [Cloud Run: Rollbacks, gradual rollouts, and traffic migration](https://docs.cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration) / [gcloud run services update-traffic](https://docs.cloud.google.com/sdk/gcloud/reference/run/services/update-traffic)
- [actions/checkout releases](https://github.com/actions/checkout/releases) / [pnpm/action-setup](https://github.com/pnpm/action-setup)
- [fsouza/fake-gcs-server](https://github.com/fsouza/fake-gcs-server)
