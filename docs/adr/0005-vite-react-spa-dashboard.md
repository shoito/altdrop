# ADR-0005: ダッシュボードは Vite + React SPA(Next.js 不採用)

- **ステータス**: 承認済み
- **日付**: 2026-08-01
- **関連**: [ADR-0001](./0001-single-cloud-run-service.md)

## コンテキスト

旧設計では `apps/web` を Next.js、`apps/api` を Hono として別サービスに分けていた。この分割が [ADR-0001](./0001-single-cloud-run-service.md) の ALB(パスルーティング)を必要としていた側面もある。

ダッシュボードの実態を見ると、Next.js を選ぶ根拠が薄い。

- 画面は 2 つだけ(自分のサイト一覧 / 全体一覧)。データはすべて IAP 越しの認証済み API から取得する
- **SEO は不要**。全体が IAP 配下で検索エンジンは到達できず、`/robots.txt` でも全面 Disallow している
- 初期表示速度の要求は組織内ツール水準。min_instances=0 でコールドスタート数秒を許容する構成と釣り合っている
- web と api を別パッケージにすると、Hono RPC の `AppType` がパッケージ境界をまたぐ。型を `shared` に出すか、server をビルドしてから web を型チェックする依存関係が生まれる

## 決定

Next.js は採用しない。**Vite + React SPA(完全 CSR)を `apps/server` パッケージ内に同居**させ、`vite build` の出力 `dist/public` を Hono の `serveStatic` で配信する。データ取得は TanStack Query v5 + Hono RPC クライアント(同一オリジンの `/api`)。ルーティングはクライアント側で行い、serveStatic の未ヒット GET は `index.html` にフォールバックさせる。

## 検討した代替案

| 代替案 | 却下した理由 |
|---|---|
| Next.js(App Router、standalone 出力) | SSR 要件がないのに Node サーバーが 1 つ増える。IAP 配下では SEO の恩恵がゼロで、初期表示の改善も組織内ツールの要求水準を超えている |
| Next.js を静的エクスポートして Hono が配信 | SSR を捨てるなら Next.js を使う理由がほぼ残らず、ビルドパイプラインの複雑さだけが残る |
| SPA を別パッケージ `apps/web` に切る(Vite のまま) | Hono RPC の `AppType` がパッケージ境界を越えるため、型を `shared` に出すか server のビルド成果物に依存させる必要がある。同一パッケージならソース内 import で完結する |

## 結果

- Docker イメージが Node ランタイム 1 つ + 静的ファイルだけになり、`turbo prune --docker` によるビルドが単純に保たれる
- **RPC の型契約テストが構造的に成立する**。`AppType` に破壊的変更が入ると `turbo typecheck` が client 側の型解決に失敗するため、専用のテストを書かなくても検出される
- Vite の dev server が `/api`・`/s`・`/gcs-upload` を Hono へプロキシする構成で、フロント・サーバー両方の HMR が 1 コマンド(`pnpm dev`)で立ち上がる
- **受け入れたコスト: サーバーサイドレンダリングの余地がなくなった**。初回表示は空の HTML → JS ダウンロード → データ取得という往復になる。将来 SEO や初期表示が要件化した場合、SPA を捨てるところからやり直しになる
- SPA ルーティングのフォールバック(未ヒット GET → `index.html`)が `/s/*` や `/api/*` を巻き込まないよう、ルート登録の順序に依存する設計になった。順序を崩すとサイト配信や API が SPA の HTML を返すという分かりにくい壊れ方をする
- SPA が server と同一パッケージのため、フロントエンドの依存が server の `node_modules` に入る。ランタイム依存とビルド専用依存の切り分けは Dockerfile の `pnpm deploy --prod` 1 行に依存しており、実際にそこが壊れる事故が起きた([ADR-0015](./0015-environment-identifier-prd.md))
