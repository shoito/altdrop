# altdrop

組織内向け静的サイト即席ホスティング(Cloudflare Drop 代替)。pnpm + turbo モノレポ、単一 Cloud Run サービス。

## コマンド

- `pnpm install` / `pnpm dev`(Vite :5173 + Hono :8787 ダッシュボード / :8788 サイト配信。事前に `docker compose up -d gcs` と `.env.example` → `.env.local`)
- lint / format はルートの biome: `pnpm lint` / `pnpm format`(turbo に lint タスクはない)
- `pnpm turbo run typecheck test build [--affected]`
- E2E: `docker compose -f compose.e2e.yaml up -d && pnpm turbo run build --filter=@altdrop/server && pnpm --filter @altdrop/e2e test:e2e`
- 単一パッケージ: `pnpm --filter @altdrop/server test`
- バッチの手動実行(ジョブ名付き。`dev` にしないこと — ルートの `pnpm dev` で誤実行されるため):
  `GCS_BUCKET=altdrop-local-sites STORAGE_EMULATOR_HOST=http://localhost:4443 pnpm --filter @altdrop/batch dev:cleanup`

## アーキテクチャ(要点)

- DB なし。メタデータは GCS `meta/{siteId}` の custom metadata(kebab-case: owner / created-at /
  expires-at / title / size-bytes / file-count / state / schema-version)。定義は `packages/shared/src/meta-keys.ts` が単一の真実
  (上限値は `packages/shared/src/limits.ts`、zod スキーマは `packages/shared/src/schemas.ts`)
- `apps/server` = Hono + Vite React SPA 同居(:8787)。`/api`(RPC)・`/s/{siteId}/*`(配信)・SPA
- 認証は IAP(Cloud Run 直接統合)。`AUTH_MODE=emulate` + `x-dev-user` はローカル/E2E 専用
  (`NODE_ENV=production` では起動エラー)。認可判断は JWT 検証結果のみ
- siteId は `^[a-z0-9]{20}$`。`/s/*` は SITES_ORIGIN の Host でのみ配信(ダッシュボードオリジンでは 308)。CSP sandbox は使わない — 隔離は配信オリジン分離で担保(application.md §8)
- `apps/batch`: 期限切れサイトの日次削除(Cloud Run Jobs + Scheduler)

## 規約

- API 型は Hono RPC(AppType)。手書き fetch 禁止。変更系は `x-altdrop-requested` ヘッダ必須
- 共有定数・スキーマは `packages/shared` のみ。循環依存禁止
- コメント・コミットメッセージは英語
- zip 展開に触れる変更は必ず `lib/extract.ts` の検証パイプラインを通し、攻撃系 unit テストを更新すること

## 禁止事項

- `terraform apply` / gcloud の変更系コマンドをローカルから実行しない(CI 経由のみ)
- production ブランチへの直接 push 禁止(昇格は `/release` の PR 方式)

## 設計ドキュメント

- 設計を変える変更をしたら `docs/design/`(overview / application / infrastructure / cicd)の該当ファイルも同じコミットで更新する
- **代替案の比較を伴う判断をしたら `docs/adr/` に ADR を1本追加する**(索引 `docs/adr/README.md` も更新)。既存 ADR の本文は書き換えず、覆すときは新 ADR を追加して古い方を「置き換え済み」にする
- 設計文書に判断の根拠を書き写さない(ADR が単一の真実。設計文書からは ADR を参照する)
- **UI を作る / 変えるときは必ず [DESIGN.md](./DESIGN.md) に従う**(ビジュアルアイデンティティの単一の真実。google-labs-code/design.md 形式)
