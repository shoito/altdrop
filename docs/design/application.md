# altdrop アプリケーション設計

最終更新: 2026-12-23 / ステータス: 承認済み設計

単一 Cloud Run サービス構成(apps/server = Hono + Vite React SPA 同居)。旧設計(apps/web=Next.js / apps/api 分割)は廃止済み。全体像は [overview.md](./overview.md) を参照。

---

## 1. 技術スタックとバージョン(2026-08-01 時点)

ローカル実測: **Node 24.16.0 / pnpm 11.3.0 / Docker 29.5.2**。

| 技術 | 採用バージョン | 備考 |
|---|---|---|
| Node.js | **24.x**(Active LTS、EOL 2028-04-30。ローカル実測 24.16.0) | `"engines": { "node": ">=24" }` |
| pnpm | **11.x** | `"packageManager": "pnpm@11.3.0"`(ローカル実測値で固定)。CI は corepack に依存せず standalone インストール |
| Turborepo | **2.10.x** | 設定キーは `tasks`(1.x の `pipeline` は廃止済み) |
| TypeScript | **7.0.x**(Go ネイティブ版、2026-07 GA) | ツールチェーン非互換が出た場合は 5.9 系へフォールバック |
| Vite | **7.x** | SPA ビルド + 開発サーバー(`/api`・`/s`・`/gcs-upload` を Hono へプロキシ) |
| React | **19.x** | SPA(完全 CSR) |
| Hono | **4.12.x** | サーバー本体 + Hono RPC。SPA とサーバーが同一パッケージのためバージョン不一致問題は構造的に発生しない |
| @hono/node-server | 最新安定 | Cloud Run(Node ランタイム)用アダプタ + `serveStatic` |
| @google-cloud/storage | **7.21.x** | GCS クライアント(JSON API)。`STORAGE_EMULATOR_HOST` を自動認識 |
| Vitest | **4.1.x** | 単体 + 統合テスト |
| zod + @hono/zod-validator | **zod v4 系** | リクエストバリデーション兼 RPC 入力型 |
| jose | v6 系 | IAP JWT(ES256)検証 |
| yauzl | 最新安定 | サーバー側 zip 展開(random access・低メモリ) |
| fflate | 最新安定 | ブラウザ側フォルダ zip 化 |
| nanoid / mrmime / p-limit | 最新安定 | siteId 生成 / Content-Type 決定 / 並列制御 |
| TanStack Query | v5 | SPA のデータ取得 |
| @playwright/test | 最新安定 | E2E(`e2e/` パッケージのみ依存。詳細は [cicd.md](./cicd.md) §5) |

---

## 2. モノレポ構成

```
altdrop/
├── pnpm-workspace.yaml
├── turbo.json
├── package.json                 # private, packageManager: pnpm@11.3.0
├── tsconfig.base.json           # strict / nodenext / es2023 / verbatimModuleSyntax
├── compose.yaml                 # server + fake-gcs-server(標準 Compose 仕様)
├── apps/
│   ├── server/                  # @altdrop/server: Hono + Vite React SPA(単一 Cloud Run サービス)
│   └── batch/                   # @altdrop/batch: クリーンアップ(Cloud Run Jobs)
├── packages/
│   └── shared/                  # @altdrop/shared: 定数・zod スキーマ・メタデータキー(単一の真実)
└── e2e/                         # @altdrop/e2e: Playwright(workspace に含める)
```

```yaml
# pnpm-workspace.yaml
packages:
  - "apps/*"
  - "packages/*"
  - "e2e"
```

```jsonc
// turbo.json(Turborepo 2.x)
{
  "$schema": "https://turborepo.dev/schema.json",
  "tasks": {
    "build": { "dependsOn": ["^build"], "outputs": ["dist/**"] },
    "typecheck": { "dependsOn": ["^build"] },
    "lint": {},
    "test": { "dependsOn": ["^build"] },
    "test:integration": { "cache": false },   // fake-gcs-server 依存のためキャッシュ無効
    "dev": { "cache": false, "persistent": true }
  }
}
```

- `packages/shared`: `exports` は `./dist/*.js` + `./dist/*.d.ts`(`tsc` でビルド。turbo の `^build` で server / batch / e2e より先に走る)
- 依存方向: `server → shared`、`batch → shared`、`e2e → shared`(fixture・定数参照)。循環依存禁止

### apps/server の内部構成

```
apps/server/
├── package.json          # name: @altdrop/server
├── vite.config.ts        # build.outDir: dist/public, proxy は reserved-paths.ts から生成
├── index.html            # SPA エントリ
├── src/
│   ├── server/
│   │   ├── index.ts      # @hono/node-server で起動(PORT=8787)+ serveStatic(dist/public)
│   │   ├── app.ts        # ルート合成。export type AppType
│   │   ├── rpc.ts        # hcWithType(型プリコンパイル)
│   │   ├── env.ts        # env の zod パース(emulate × production の起動時検査を含む)
│   │   ├── middleware/
│   │   │   ├── iap.ts    # IAP JWT 検証 / AUTH_MODE=emulate
│   │   │   └── csrf.ts   # 変更系に x-altdrop-requested ヘッダ必須化
│   │   ├── routes/
│   │   │   ├── sites.ts       # /api/sites 管理 API(RPC 対象)
│   │   │   ├── serve.ts       # /s/:siteId/* 配信(RPC 対象外)
│   │   │   └── gcs-upload.ts  # /gcs-upload/:siteId プロキシ(emulate 時のみ登録)
│   │   └── lib/
│   │       ├── storage.ts     # StoragePort(GCS 操作の薄い抽象。テストで差し替え)
│   │       ├── meta.ts        # meta/{siteId} の読み書き・precondition
│   │       ├── extract.ts     # zip 展開パイプライン
│   │       ├── site-id.ts     # siteId 生成
│   │       └── bounded-map.ts # 挿入順で最古を捨てる件数上限ヘルパー
│   │       ├── meta-cache.ts  # 配信用メタキャッシュ(TTL 60s / 上限 1000)+ invalidate
│   │       └── audit.ts       # 監査ログ(構造化 JSON)
│   ├── shared/               # server / client の双方が使う純粋ロジック
│   │   ├── zip-names.ts      # エントリ名の文字コード判定・除外リスト(ADR-0023)
│   │   └── zip-plan.ts       # zip エントリ検証・単一トップ dir strip・index.html 必須判定
│   └── client/
│       ├── main.tsx / App.tsx
│       ├── components/        # drop-zone / upload-flow / site-table / confirm-dialog
│       └── lib/api-client.ts  # Hono RPC クライアント
└── dist/
    ├── index.js               # tsc/esbuild 出力(サーバー)
    └── public/                # vite build 出力(SPA)
```

ビルド: `build` スクリプト = サーバー(tsc → `dist/`)+ `vite build`(→ `dist/public`)。開発時は `pnpm dev` = Vite dev server(:5173、プロキシ)+ Hono(tsx watch、:8787 ダッシュボード / :8788 サイト配信)の並行起動。

---

## 3. server 全仕様

### 3.1 ルート表

| ルート | 認証 | 用途 |
|---|---|---|
| `GET /healthz` | なし(originRouting / iapAuth より前に登録) | **Cloud Run startup/liveness probe 専用**。両オリジンで応答する。外部からの死活確認には使わない |
| `GET /robots.txt` | なし(同上) | `User-agent: *` / `Disallow: /`。IAP 配下では到達しないが、run.app URL や将来の構成変更に対する多層防御。両オリジンで応答 |
| `GET /api/healthz` | IAP | アプリレベルの死活確認(GET のため CSRF ガード非該当) |
| `GET /api/me` | IAP | IAP 検証済み email と管理者判定 `{ email, isAdmin }`(SPA の全サイトタブ表示に使う) |
| `POST /api/sites` | IAP + CSRF | サイト作成 + resumable セッション開始。**`zipBytes > MAX_ZIP_BYTES` は 413** |
| `POST /api/sites/:siteId/finalize` | IAP + CSRF | zip 検証・展開 → state=active(新規・再デプロイ共用) |
| `POST /api/sites/:siteId/redeploy` | IAP + CSRF | **再デプロイ用 resumable セッション開始**(owner/admin のみ、`state=active` 必須)。以降は finalize まで新規と同一フロー。`zipBytes > MAX_ZIP_BYTES` は 413 |
| `GET /api/sites?scope=mine\|all` | IAP | 一覧。`state=active` のみ表示。**`state=uploading` は scope=mine の自分の分のみ表示**。**scope=all は admin のみ(他は 403)** |
| `PATCH /api/sites/:siteId` | IAP + CSRF | 期限延長 `{ extendDays }`(上限 now+90 日)。`state=active` 以外と楽観ロック競合は 409 |
| `DELETE /api/sites/:siteId` | IAP + CSRF | 即時削除 → 204。`state=deleting` へ遷移(`ifMetagenerationMatch`)してから実体を消し、meta を最後に消す。途中で失敗しても配信は止まっており、再実行か batch が完了させる |
| `GET /s/:siteId/*` | IAP | サイト配信(§3.6) |
| `PUT /gcs-upload/:siteId` | IAP(emulate) | **`AUTH_MODE=emulate` 時のみ登録**される GCS アップロードプロキシ(§4.4) |
| `GET /*`(上記以外) | IAP | SPA 静的配信(`serveStatic(dist/public)`+ SPA fallback で `index.html`) |

`app.ts` は RPC 型推論のためメソッドチェーンで合成する:

```ts
const app = new Hono()
  .get('/healthz', (c) => c.json({ ok: true }))   // probe 専用。以降のミドルウェアより前
  .use('*', clickjackingHeaders())                 // ダッシュボード応答に XFO / frame-ancestors
  .use('*', originRouting(env))                    // Host によるオリジン振り分け(§8)
  .use('*', iapAuth())
  .route('/s', serveRoutes)                        // 配信(型公開不要)
  .route('/gcs-upload', gcsUploadProxy)            // emulate 時のみ有効なプロキシ
  .basePath('/api')
  .use('*', csrfGuard())                           // POST/PATCH/DELETE のみ検査
  .get('/healthz', (c) => c.json({ ok: true }))
  .get('/me', ...)
  .post('/sites', zValidator('json', createSiteSchema), ...)
  .post('/sites/:siteId/redeploy', zValidator('json', redeploySchema), ...)
  .post('/sites/:siteId/finalize', ...)
  .get('/sites', zValidator('query', listQuerySchema), ...)
  .patch('/sites/:siteId', zValidator('json', extendSchema), ...)
  .delete('/sites/:siteId', ...)

export type AppType = typeof app
```

SPA 配信は `index.ts` 側で `app` の後段に接続(`serveStatic({ root: './dist/public' })` → 未ヒットの GET は `index.html` を返す)。ダッシュボード(SPA・`/api`)の応答には `X-Frame-Options: DENY`(`Content-Security-Policy: frame-ancestors 'none'` 併記)を付与する。

### 3.2 IAP JWT 検証(middleware/iap.ts)

検証済み仕様:
- IAP は `x-goog-iap-jwt-assertion` ヘッダで JWT を付与。署名 **ES256**、JWKS は `https://www.gstatic.com/iap/verify/public_key-jwk`、`iss` は `https://cloud.google.com/iap`
- **Cloud Run 直接 IAP の `aud` は `/projects/{PROJECT_NUMBER}/locations/asia-northeast1/services/altdrop` 形式**(LB 経由の `/projects/…/global/backendServices/…` 形式ではない)。Terraform が組み立てて env `IAP_AUDIENCE` で注入し、アプリは形式に無関心とする

```ts
import { createRemoteJWKSet, jwtVerify } from 'jose'

const JWKS = createRemoteJWKSet(new URL('https://www.gstatic.com/iap/verify/public_key-jwk'))

export const iapAuth = (): MiddlewareHandler => async (c, next) => {
  if (env.AUTH_MODE === 'emulate') {              // ローカル / E2E 専用(§6.2)
    c.set('userEmail', c.req.header('x-dev-user') ?? env.DEV_USER_EMAIL)
    return next()
  }
  const token = c.req.header('x-goog-iap-jwt-assertion')
  if (!token) return c.json({ error: 'unauthenticated' }, 401)
  const { payload } = await jwtVerify(token, JWKS, {
    issuer: 'https://cloud.google.com/iap',
    audience: env.IAP_AUDIENCE,
    algorithms: ['ES256'],
  })
  c.set('userEmail', payload.email as string)
  await next()
}
```

- **認可判断は必ず JWT 検証結果のみ**を使う。`x-goog-authenticated-user-email` は参考情報(構成によっては偽装リスク)
- **`NODE_ENV=production` で `AUTH_MODE=emulate` の場合は env.ts のパース時に起動エラー**(フェイルクローズ)

### 3.3 認可ポリシー

- 一覧は**自分のサイトのみ**(scope=mine)。**scope=all(全サイト一覧)は `ADMIN_EMAILS` のメンバーのみ**(他は 403)。URL を知っていれば閲覧自体は組織内の誰でも可能(IAP 内)という前提は変わらない
- **延長・削除・再デプロイは owner のみ**。`ADMIN_EMAILS`(カンマ区切り env)のメンバーは全サイト操作可
- 他人のサイトへの延長 / 削除 / 再デプロイは 403
- エラーは RPC の型推論を保つため `c.json({ error: ... }, status)` 形式(`c.notFound()` は使わない)

### 3.4 エラー仕様

| status | 条件 |
|---|---|
| 400 | zod バリデーション不正、不正パス(`..`・NUL・`\`)、finalize 時の `index.html` 欠落(strip 後ルート) |
| 401 | IAP JWT 欠落 / 検証失敗 |
| 403 | owner でも admin でもない変更操作、CSRF ヘッダ(`x-altdrop-requested`)欠落 |
| 404 | siteId 形式不一致 / meta 不在 / `state !== active`(配信)、対象サイト不在(API) |
| 409 | 楽観ロック競合(GCS 412 を変換)。`state=deleting` のサイトへの延長・finalize |
| 410 | 期限切れサイトの配信(簡易 HTML「このサイトは期限切れです(タイトル: {title})」を返す) |
| 413 | `POST /api/sites` の `zipBytes > MAX_ZIP_BYTES`、finalize 時の実サイズ超過 |
| 503 | 展開セマフォ(同時 2 件)を取得できない場合。`Retry-After` 付き。クライアントが再試行 |

### 3.5 監査ログ

削除・延長の実行時に構造化 JSON ログを出力する(Cloud Logging で追跡可能):

```json
{ "severity": "NOTICE", "event": "site.delete", "siteId": "...", "userEmail": "...", "action": "delete" }
{ "severity": "NOTICE", "event": "site.extend", "siteId": "...", "userEmail": "...", "action": "extend", "newExpiresAt": "..." }
{ "severity": "NOTICE", "event": "site.redeploy", "siteId": "...", "userEmail": "...", "action": "redeploy" }
```

### 3.6 サイト配信 `/s/:siteId/*`(routes/serve.ts)

1. **siteId 検証**: `^[a-z0-9]{20}$` に不一致なら 404
2. **メタ確認**: `meta-cache`(TTL 60 秒 + 件数上限 1000。挿入順で最古を破棄)経由で `meta/{siteId}` を取得
   - 不在 or `state !== 'active'` → 404
   - `expires-at < now` → **410 Gone**(簡易 HTML。バッチ削除前でも配信停止)
   - **DELETE API 成功時に同一プロセスのキャッシュを invalidate**。本番マルチインスタンスでは「削除後最大 60 秒配信が残存しうる」を仕様とする(E2E・ローカルは単一インスタンスのため即 404 が決定的)
3. **パス解決**:
   - `/s/:siteId`(スラッシュ無し)→ `308` で `/s/:siteId/` へリダイレクト
   - パスが `/` で終わる → `index.html` を補完
   - デコード後に `..` セグメント・NUL・バックスラッシュを含む → 400
   - デコード後に NFC へ正規化する(オブジェクト名は NFC。macOS で書かれた HTML のリンクは NFD のことがある)
   - オブジェクト `sites/{siteId}/{path}` 不在で最終セグメントに `.` が無い → `{path}.html` があればそれを配信、無ければ `308` で `{path}/` へ(クエリは維持)
   - それでも不在 → `sites/{siteId}/404.html` があれば status 404 で配信、無ければプレーン 404
4. **配信**: `file.createReadStream()` を Web Stream に変換。Content-Type は展開時に GCS オブジェクトへ設定済みの値を転送(配信時の推測はしない)
5. **条件付き GET**: GCS の ETag を引用符付きで転送し、`If-None-Match` と弱い比較で一致すれば 304(オブジェクト本体は開かない)
6. **Range**: 単一範囲に 206 / 416 で応答する(Safari は Range 非対応だと動画・音声を再生しない)。複数範囲と `If-Range` 不一致は全体を 200 で返す
7. **圧縮**: Cloud Run は応答を圧縮しないため、テキスト系を `hono/compress` で gzip する。206 と HEAD は対象外
8. **絶対パスの救済**: 配信オリジンの `/s/*` 以外への GET / HEAD は、Referer がホスト中のサイトなら `307` で `/s/{siteId}{path}` へ戻す([ADR-0022](../adr/0022-referer-rescue-for-absolute-paths.md))

レスポンスヘッダ表(`/s/*`):

| ヘッダ | 値 |
|---|---|
| `Content-Type` | GCS メタデータの値(展開時に決定。UTF-8 と確認できたテキストには `charset=utf-8` を付ける) |
| `ETag` | GCS の値(圧縮時は `W/` 付き) |
| `Accept-Ranges` / `Vary` | `bytes` / `Accept-Encoding` |
| `Cache-Control` | `.html`: `private, no-cache` / それ以外: `private, max-age=300`(IAP 保護コンテンツのため **private 必須**) |
| `X-Content-Type-Options` | `nosniff` |
| `X-Robots-Tag` | `noindex, nofollow`(200 / 304 / 404 / 410 すべてに付与) |
| (CSP) | **付けない** — 隔離は配信オリジン分離で担保(§8) |

### 3.7 Hono RPC の型共有

SPA とサーバーが同一パッケージのため、型はソース内 import で完結する。IDE 負荷軽減のため `hcWithType` パターンを採用:

```ts
// src/server/rpc.ts
import { hc } from 'hono/client'
import type { AppType } from './app'

export type Client = ReturnType<typeof hc<AppType>>
export const hcWithType = (...args: Parameters<typeof hc>): Client => hc<AppType>(...args)
```

```ts
// src/client/lib/api-client.ts
import { hcWithType } from '../../server/rpc'

export const api = hcWithType('/', {
  headers: { 'x-altdrop-requested': '1' },   // CSRF ガード(§8)
}).api
```

---

## 4. アップロードフロー(3 段階)

> 判断の経緯: [ADR-0009](../adr/0009-server-initiated-resumable-upload.md)

### 4.1 方式

検証済み: **Cloud Run の HTTP/1 リクエスト上限は 32 MiB**、リクエストタイムアウト最大 60 分。大容量 zip をサーバー経由で受けることはできないため、**サーバー起点の GCS resumable セッション**を採用する。サーバーが自身の SA 資格情報でセッションを開始し、セッション URI をブラウザへ返す。ブラウザは署名不要でチャンク PUT する。

```
ブラウザ                    apps/server                       GCS
   │ ① POST /api/sites ─────▶ │ zipBytes > MAX_ZIP_BYTES → 413
   │   {title?, zipBytes}     │ siteId 生成
   │                          │ meta/{siteId} 作成 (ifGenerationMatch:0, state=uploading)
   │                          │ createResumableUpload( ────────▶ │ セッション URI 発行
   │                          │   staging/{siteId}/site.zip,
   │                          │   origin: PUBLIC_ORIGIN,
   │                          │   x-upload-content-length: zipBytes )
   │ ◀── {siteId, uploadUrl}  │   ※emulate 時は uploadUrl = /gcs-upload/{siteId}
   │ ② PUT uploadUrl(8 MiB チャンク, Content-Range, 進捗表示・失敗チャンク再送)──▶ │
   │ ③ POST /api/sites/:id/finalize ─▶ │ zip 検証・展開(§4.3)──▶ sites/{siteId}/...
   │ ◀──────────── {site}     │ meta 更新(state=active)/ staging 削除
```

- セッション開始時に `origin: PUBLIC_ORIGIN` を指定 → GCS がそのオリジンへ CORS 応答を返す(バケット CORS 設定はフォールバックとして Terraform 側にも設定 — infrastructure.md §5)
- `x-upload-content-length` で宣言サイズ超過の PUT を GCS 側で拒否。finalize でも実サイズを再検証(超過は 413)
- **セッション URI は bearer トークン相当**: 保持者は追加認証なしで書込可能(GCS 公式)。取扱い — TLS 必須・**ログ出力禁止**・レスポンス以外に露出させない。漏えい時の実害は `staging/{siteId}/site.zip` への書込に限定され、finalize 時の再検証 + `staging/` の age=1d ライフサイクルで緩和

### 4.2 siteId 生成

```ts
import { customAlphabet } from 'nanoid'
export const newSiteId = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 20)
// 36^20 ≈ 2^103。衝突は ifGenerationMatch:0 の 412 で検出 → 再生成
```

### 4.3 zip 展開の安全対策(lib/extract.ts)

上限値(`packages/shared/src/limits.ts` に定数化):

```ts
export const MAX_ZIP_BYTES          = 100 * 1024 * 1024        // 100 MiB
export const MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024        // 512 MiB
export const MAX_FILE_COUNT         = 5_000
export const MAX_SINGLE_FILE_BYTES  = 100 * 1024 * 1024        // 100 MiB
export const MAX_ENTRY_PATH_BYTES   = 500  // GCS オブジェクト名上限 1024 バイトから prefix 分を控除
```

finalize 内の手順:

1. staging オブジェクトのサイズ検証(≤ MAX_ZIP_BYTES。超過は 413)
2. `/tmp/{siteId}.zip` へストリームダウンロード(Cloud Run gen2 の /tmp はメモリバック → サービスは **memory 2Gi / cpu 2 / concurrency 16 / timeout 900s**(zip 100 MiB 上限のため 2Gi で十分)。展開は**プロセス内セマフォで同時 2 件**に制限し、取得不能時は即 `503 + Retry-After`)
3. `yauzl.open`(central directory 検証 + random access。zip の性質上、純粋ストリーミング展開はしない)。エントリ名は生バイトで受け取り、`zip-names.ts` で UTF-8 / Shift_JIS を判定する([ADR-0023](../adr/0023-publish-what-was-dropped.md))
4. エントリごとの検証(**1 件でも違反したら全体 reject**):
   - パス正規化(NFC)後、絶対パス・ドライブレター・`..` セグメント・`\`・制御文字 → 拒否(**zip slip 対策**)
   - external attributes の unix mode が symlink(`S_IFLNK`)→ 拒否
   - エントリ数 > MAX_FILE_COUNT / パス長 > MAX_ENTRY_PATH_BYTES → 拒否
   - central directory 宣言の uncompressedSize 累計 > MAX_UNCOMPRESSED_BYTES → 拒否
   - 展開中も実 inflate バイト数をカウントし、宣言値超過で即 abort(**ヘッダ詐称型 zip bomb 対策**)
   - **重複エントリパス(大文字小文字のみ異なる場合を含む)は後勝ちで上書き**(仕様として明記。reject はしない)
   - OS メタデータ・VCS・`.env*` はパス検証の後に除外する([ADR-0023](../adr/0023-publish-what-was-dropped.md))
5. 全エントリが単一トップディレクトリ配下なら、そのディレクトリを strip(`dist.zip` → `/` 直下に公開する UX)
6. **strip 後のルートに `index.html` が無ければ 400 で拒否**(本家 Cloudflare Drop 準拠。GCS へのアップロード開始前に判定)。meta は uploading のまま残り、batch が 24h 後に GC
7. **全エントリを一度展開して捨て、サイズと CRC-32 を検証する**。ここまで GCS には何も書かないため、壊れた zip が既存サイトを部分的に上書きすることはない
8. 各エントリを `sites/{siteId}/{path}` へ並列アップロード(p-limit 8)。1 件でも失敗したら残りを中止し、実行中のものを待ってから失敗を返す。`contentType` は拡張子から決定(mrmime)、不明は `application/octet-stream`
9. meta を `state=active` + `size-bytes` / `file-count` に更新(`ifMetagenerationMatch`)、staging zip 削除

**finalize の冪等性**: staging zip が存在すれば処理を実行(state=uploading → 新規、state=active → 再デプロイ §4.5)。staging zip が無い場合、state=active なら即 200(処理済み)、state=uploading なら 409。展開途中失敗の再実行は同名オブジェクト上書きで安全。

### 4.4 ローカル / E2E 用プロキシルート `/gcs-upload/*`(routes/gcs-upload.ts)

fake-gcs-server の CORS/preflight 対応は不完全(既知 issue)であり、実ブラウザからの直 PUT は失敗する。よって**ローカル / E2E ではプロキシ経由を「正」とする**:

- `AUTH_MODE=emulate` のときのみルート登録(本番では存在しない)
- `POST /api/sites` は emulate 時、実セッション URI をプロセス内 Map(`siteId → sessionUri`)に保持し、`uploadUrl` として相対パス `/gcs-upload/{siteId}` を返す
- `PUT /gcs-upload/:siteId` は `Content-Range` 等のヘッダとボディをそのまま実セッション URI(fake-gcs-server)へ中継する
- 本番は GCS セッション URI への直 PUT(バケット CORS + `origin` 指定で成立)

### 4.5 再デプロイ(URL 維持で中身差し替え)

同一 siteId のまま中身を差し替える**明示的操作**。通常アップロードは常に新 siteId を採番し、フォルダ名 / zip 名による自動上書きは行わない(「同名だが別物」で既存サイトが黙って消える事故の防止)。

1. `POST /api/sites/:siteId/redeploy` `{ zipBytes }`: owner/admin 検証 + `state=active` 検証(それ以外は 409)→ `staging/{siteId}/site.zip` への resumable セッション開始(§4.1 と同一。emulate 時は `/gcs-upload/{siteId}`)
2. ブラウザがチャンク PUT(§4.1 ② と同一)
3. `POST /api/sites/:siteId/finalize`: state=active + staging zip 存在を検知して再デプロイモードで実行
   - zip 検証・展開は §4.3 と完全に同一パイプライン(**index.html 必須を含む**)。検証に失敗した場合は既存サイトに一切触れず 4xx(**旧内容がそのまま配信され続ける**)
   - 検証通過後、新ファイル群を `sites/{siteId}/` へ上書きアップロード → 既存オブジェクトを list し、新セットに無いものを削除(stale 除去)
   - meta 更新: `expires-at = max(現在の値, now + 30 日)`([ADR-0024](../adr/0024-redeploy-never-shortens-expiry.md))、`size-bytes` / `file-count` 更新(`ifMetagenerationMatch`)。`state` は active のまま(**配信は無停止**)
   - meta-cache invalidate + 監査ログ `site.redeploy`

仕様として明記する割り切り:
- 差し替え中は新旧ファイルが一時的に混在しうる(上書き → stale 削除の順)。組織内プレビュー用途では許容
- アセットの `Cache-Control: private, max-age=300` により、再デプロイ直後は最大 5 分ブラウザキャッシュの旧アセットが使われうる(html は no-cache のため次回アクセスで新版に収束)
- 同一サイトへの並行再デプロイは guard しない(最後の finalize の meta 更新が勝つ。owner/admin 限定のため実害は低い)。中断された再デプロイは staging の age=1d ライフサイクルで自然回収され、サイトは旧内容のまま残る

---

## 5. GCS レイアウトとメタデータ

> 判断の経緯: [ADR-0004](../adr/0004-gcs-custom-metadata-as-source-of-truth.md)

単一バケット(環境別): **`altdrop-{env}-sites`**(env: dev / prd / local / e2e)

| プレフィックス | 内容 | 生成者 / 削除者 |
|---|---|---|
| `meta/{siteId}` | 0 バイトのマーカーオブジェクト。custom metadata が真実の源 | server / server・batch |
| `sites/{siteId}/{path}` | 展開済み静的ファイル | server(finalize)/ server・batch |
| `staging/{siteId}/site.zip` | アップロード直後の zip | ブラウザ(resumable)/ server・**ライフサイクルルール(age=1d)** |

### custom metadata キー定義(`packages/shared/src/meta-keys.ts` が単一の真実)

検証済み制約: custom metadata はキー + 値の合計 8 KiB/オブジェクトまで。**title は `encodeURIComponent` で格納**(非 ASCII 防御)。

| キー | 値の例 | 備考 |
|---|---|---|
| `owner` | `taro@example.com` | IAP 検証済み email |
| `created-at` | `2026-08-01T09:00:00Z` | RFC3339 |
| `expires-at` | `2026-08-31T09:00:00Z` | 作成時 = created-at + 30 日。延長で更新。上限 now+90 日 |
| `title` | `dev%20preview` | URI エンコード済み。省略時 siteId |
| `size-bytes` | `10485760` | 展開後合計 |
| `file-count` | `123` | |
| `state` | `uploading` \| `active` \| `deleting` | 状態機械 |
| `schema-version` | `1` | 将来のマイグレーション用 |

### 楽観ロック

- **新規作成**: `ifGenerationMatch: 0`(不存在時のみ成功)→ siteId 衝突・二重作成を排除
- **メタデータ更新**(延長・state 遷移): 読取時の `metageneration` を `ifMetagenerationMatch` に指定。412 は API が **409** に変換
- 一覧: `objects.list`(prefix=`meta/`)。JSON API の list 応答は custom metadata を含むため 1 リクエスト(+ページング)で完成。`fields` で応答を絞る

---

## 6. SPA 側設計(src/client)

### 6.1 画面構成

| 画面 | 内容 |
|---|---|
| `/`(ダッシュボード) | ドロップゾーン + 「自分のサイト」一覧 |
| `/all` | 全サイト一覧(scope=all)。**admin(`ADMIN_EMAILS`)のみ**。非 admin にはナビゲーション非表示(API 側でも 403) |

共通コンポーネント: `drop-zone`(DnD 受付)/ `upload-flow`(zip 化 → アップロード進捗 → finalize のステートマシン)/ `site-table`(URL コピー・所有者・作成日・期限・サイズ + 延長/削除/**再デプロイ(更新)**操作 — 変更系操作は owner/admin の行のみ表示。期限切れ 3 日以内を強調)。再デプロイは `upload-flow` を siteId 付きで再利用/ `confirm-dialog`。

- データ取得は TanStack Query v5 + Hono RPC クライアント(同一オリジン `/api`)。すべてクライアントサイド
- 一覧は `state=active` のみ。**`state=uploading` は自分の一覧にのみ「アップロード中」として表示**
- **IAP セッション切れ対応**: RPC 共通エラーハンドラで 401 / リダイレクト起因の失敗を検知したら `location.reload()`(IAP 再認証フローに乗せる)。長時間アップロード中の失効もリトライ前にリロード誘導
- `X-Requested-With: XMLHttpRequest` を全リクエストに付ける。無いと IAP がセッション切れに 302 を返すことがあり、fetch からは通信エラーにしか見えない
- 新規アップロードが転送失敗、または zip の不備で拒否されたときは、残った `uploading` のサイトを DELETE する(ベストエフォート。最終的な回収は batch)。一覧の「アップロード中」の行も所有者が削除できる
- ヘルプに配信制約を明記: 絶対パスの補正とルーティングの制約、自動で除外されるファイル(§3.6、§4.3)

### 6.2 ドラッグ&ドロップとアップロード進捗

- `DataTransferItem.webkitGetAsEntry()` でフォルダ再帰走査。フォールバックとして `<input type="file" webkitdirectory>` と zip 単体選択
- フォルダ投下時はブラウザ内で **fflate により zip 化**(テキスト系は deflate、圧縮済みの形式は store)→ 以降 zip 投下と同一フロー
- 単一ファイルは `.zip` と `.html` / `.htm` のみ受け付ける。HTML は `index.html` として zip 化する([ADR-0023](../adr/0023-publish-what-was-dropped.md))
- クライアント側でも `MAX_ZIP_BYTES`(shared から import)を事前チェックして早期エラー
- **index.html 事前チェック**: フォルダ投下時はファイル一覧から、zip 投下時は fflate で central directory を読み、単一トップディレクトリ strip を考慮したルートに `index.html` が無ければ**アップロード開始前に即エラー**(サーバー側 finalize の 400 が最終防衛)
- アップロードは `uploadUrl` へ **8 MiB チャンクの PUT + `Content-Range`**(XHR で進捗イベント)。308 応答の `Range` ヘッダで再開位置を確認し失敗チャンク再送(1 / 2 / 4 秒の間隔で最大 3 回)
- finalize エラー(zip slip 検出等)は理由を表示。meta は uploading のまま残り、batch が 24h 後に GC

---

## 7. batch 設計

> 判断の経緯: [ADR-0013](../adr/0013-expiry-batch-deletion.md)(apps/batch、Cloud Run Jobs 日次)

単一エントリの TS スクリプト(`node dist/index.js`)。Cloud Scheduler(JST 04:00)→ Cloud Run Jobs。**Job timeout 1800s**(将来のサイト数増加を見込む)。env は server と同じく `src/env.ts` の zod スキーマで一括検証する(§9.3)。

```
1. 期限切れ削除
   for meta in list('meta/'):                     # ページネーション
     if state == 'active' && expires-at < now:
       setMetadata(state='deleting', ifMetagenerationMatch)  # 412 → 他プロセス処理中 → skip
     if state == 'deleting':
       deletePrefix('sites/{siteId}/')            # 並列削除、404 は無視
       delete('meta/{siteId}')                    # ★最後に削除(冪等性の要)

2. 中断アップロードの GC
   for meta where state == 'uploading' && created-at < now-24h:
     setMetadata(state='deleting', ifMetagenerationMatch)    # 412 → finalize 中 → skip
     delete('staging/{siteId}/site.zip', ignore404)
     deletePrefix('sites/{siteId}/')              # 部分展開の残骸
     delete('meta/{siteId}')

3. 孤児オブジェクト GC
   prefixes = list('sites/', delimiter='/')       # ★必ず meta より先に列挙する
   siteIdsWithMeta = set(list('meta/'))           #   逆順だと列挙の合間に公開されたサイトを消す
   for prefix in prefixes:
     if siteId not in siteIdsWithMeta:
       deletePrefix('sites/{siteId}/')
   # staging/ は GCS ライフサイクルルール(age=1d)で自動削除
```

**冪等性の担保**:
- meta マーカーを「最後に」消す → 途中クラッシュしても再実行時に必ず `state=deleting` から再開
- state 遷移は `ifMetagenerationMatch` 付き。多重起動時は一方が 412 で退く
- 個別削除は 404 を成功扱い

失敗が 1 件でもあれば **exit 1**(Cloud Run Jobs のリトライ + Monitoring の失敗アラートに委ねる — infrastructure.md §8)。処理件数・削除バイト数を構造化 JSON ログで出力。**Custom-Time ライフサイクルによるセーフティネットは不採用**(期限延長と矛盾しデータ消失級のため。batch 失敗アラートが代替)。

---

## 8. セキュリティ(オリジン分離)

> 判断の経緯: [ADR-0007](../adr/0007-csp-sandbox-isolation.md)(CSP sandbox・置き換え済み)→ [ADR-0008](../adr/0008-separate-site-serving-origin.md)(配信オリジン分離)

アップロードされた任意の HTML/JS を、ダッシュボード・管理 API と**別オリジン**で配信することで隔離する。CSP `sandbox` は使わない(PoC 用途で fetch / localStorage / Service Worker が動かないのは実用上の致命傷になるため)。

### 2 つのオリジン(単一 Cloud Run サービス + Host 振り分け)

| オリジン | env | 提供するもの | 拒否するもの |
|---|---|---|---|
| ダッシュボード | `PUBLIC_ORIGIN`(例 `https://altdrop.<domain>`) | SPA、`/api/*`、`/gcs-upload/*`(emulate 時) | `/s/*` → `308` で配信オリジンへリダイレクト |
| サイト配信 | `SITES_ORIGIN`(例 `https://altdrop-sites.<domain>`) | `/s/{siteId}/*` のみ | `/api/*`・SPA → `404` |

- **同一の Cloud Run サービス**に 2 つのドメインマッピングを向け、リクエストの `Host` ヘッダで判定する(ALB もワイルドカード証明書も不要)。判定は `SITES_ORIGIN` の host(ポート含む)と `Host` の一致
- 両オリジンとも IAP 配下(同一サービスのため)。**IAP サインインはドメインごとに 1 回ずつ必要**になる — 初回のみ、以後は cookie で維持
- ローカル / E2E は 1 プロセスが 2 ポートを listen して同じ判定を通す(`PORT`=ダッシュボード、`SITES_PORT`=配信)。ポートが違えばブラウザ上も別オリジン扱いになるため、本番と同じ隔離特性でテストできる
- API が返す `SiteSummary.url` は **配信オリジンの絶対 URL**(`${SITES_ORIGIN}/s/{siteId}/`)。SPA の「開く」「コピー」はこれをそのまま使う

### なぜこれで守れるか

アップロードされたサイトの JS は配信オリジンで動くため、ダッシュボード / API に対しては**クロスオリジン**になる。API は CORS 応答を一切返さないので、cookie 付きであってもレスポンスを読めない。加えて変更系 API は独自ヘッダ **`x-altdrop-requested: 1`** を必須とし(プリフライトが通らない)、IAP cookie は HttpOnly のため JS から読めない。

**受け入れるリスク**: サイト同士は同一オリジンを共有するため、サイト A の JS はサイト B のコンテンツを読める / storage を汚せる。組織内の全員が全サイトを URL で閲覧できる前提の組織内ツールであり、実害は小さいと判断した。サイトごとの完全隔離が必要になったら、`{siteId}.<sites-domain>` のワイルドカード方式(ワイルドカード証明書 + ALB)へ移行する。

### ヘッダ

- ホストサイト(`/s/*`): `X-Content-Type-Options: nosniff`、Content-Type は展開時に決定した値、`Cache-Control`(§3.6)。**CSP は付けない**
- ダッシュボード / API: `X-Frame-Options: DENY` + `Content-Security-Policy: frame-ancestors 'none'`(クリックジャッキング対策)

---

## 9. ローカル開発

### 9.1 compose.yaml(標準 Compose 仕様)

```yaml
# compose.yaml
services:
  server:
    build:
      context: .
      dockerfile: apps/server/Dockerfile
    ports: ["8787:8787", "8788:8788"]   # 8787=ダッシュボード / 8788=サイト配信
    environment:
      PORT: "8787"
      GCS_BUCKET: altdrop-local-sites
      STORAGE_EMULATOR_HOST: http://gcs:4443
      AUTH_MODE: emulate
      DEV_USER_EMAIL: dev@example.com
      PUBLIC_ORIGIN: http://localhost:8787
      SITES_ORIGIN: http://localhost:8788
      SITES_PORT: "8788"
    depends_on: [gcs]
  gcs:
    image: fsouza/fake-gcs-server:latest
    entrypoint: ["/bin/sh", "-c"]        # 起動前にバケットのディレクトリを作る
    command:
      - >-
        mkdir -p /data/altdrop-local-sites &&
        exec /bin/fake-gcs-server -data /data
        -scheme http -port 4443
        -external-url http://gcs:4443
        -public-host gcs:4443
    ports: ["4443:4443"]
    volumes: [".local/gcs-data:/data"]   # バケット altdrop-local-sites を永続化
```

- fake-gcs-server は**起動時に `-data` 配下のディレクトリを走査してバケットを作る**。`.local/` は gitignore 対象で clone 直後は空なので、先に `mkdir` しないとバケットが 1 つも無い状態で立ち上がり、`meta/` の list が 404 になる([ADR-0019](../adr/0019-local-bucket-seeding-via-compose.md))。dev / prd のバケットは Terraform が作る(infrastructure.md §5)
- **Apple Container は Compose 未対応のため、Container-Compose 経由で利用する**(README に記載)
- fake-gcs-server は `-external-url` / `-public-host` 必須(未設定だと resumable セッションの Location が到達不能 URL になる — 既知 issue)。アップロードは `/gcs-upload/*` プロキシ経由なので、セッション URI は **server から見えるホスト名**に合わせる

### 9.2 軽量モード(推奨)

```
docker compose up -d gcs      # fake-gcs-server コンテナのみ
pnpm install
pnpm dev                      # Vite dev server(:5173、/api・/s・/gcs-upload を :8787 へプロキシ)
                              # + Hono(tsx watch。:8787 ダッシュボード / :8788 サイト配信)
```

このとき server 側 env は `.env.local`(`.env.example` をコピー): `STORAGE_EMULATOR_HOST=http://localhost:4443`(ホストから見たエミュレータ)、他は compose と同値。`SITES_ORIGIN` 未設定は起動時エラー、`SITES_PORT` 未設定だと :8788 が listen されず公開サイトを開けない。

- エミュレータ指定は **`STORAGE_EMULATOR_HOST` に統一**(@google-cloud/storage が自動認識。独自 env 名は使わない)
- 複数ユーザー確認は `x-dev-user` ヘッダをブラウザ拡張等で付与(E2E は Playwright の `extraHTTPHeaders`)

### 9.3 環境変数一覧

| 変数 | server | batch | 説明 |
|---|---|---|---|
| `PORT` | ✓(**8787** に統一) | – | Cloud Run 注入値 / ローカル固定 |
| `NODE_ENV` | ✓ | – | `production` で emulate は起動エラー。batch は読まない(Dockerfile が設定するだけ) |
| `GCS_BUCKET` | ✓ | ✓ | `altdrop-{env}-sites` |
| `STORAGE_EMULATOR_HOST` | ローカル / E2E のみ | ローカルのみ | fake-gcs-server の URL |
| `IAP_AUDIENCE` | 本番必須 | – | Terraform が組み立てて注入 |
| `AUTH_MODE` | ローカル / E2E のみ(`emulate`) | – | 未設定時は必ず JWT 検証(フェイルクローズ) |
| `DEV_USER_EMAIL` | ローカルのみ | – | `x-dev-user` 欠落時のフォールバック |
| `ADMIN_EMAILS` | ✓ | – | カンマ区切り。全サイト操作可 |
| `PUBLIC_ORIGIN` | ✓ | – | ダッシュボードのオリジン。resumable セッションの `origin` 指定・Host 判定 |
| `SITES_ORIGIN` | ✓ | – | サイト配信オリジン。`SiteSummary.url` の組み立て・Host 判定 |
| `SITES_PORT` | ローカル / E2E のみ | – | 配信オリジン用の追加 listen ポート(本番は単一ポート + Host 判定)。**`NODE_ENV=production` での指定は起動時エラー** |

---

## 10. Dockerfile(turbo prune --docker 方式)

server / batch の 2 つ。いずれもマルチステージ:

```dockerfile
# apps/server/Dockerfile(batch も同構造)
FROM node:24-slim AS base
RUN npm i -g pnpm@11.3.0 turbo@2.10

FROM base AS pruner
WORKDIR /repo
COPY . .
RUN turbo prune @altdrop/server --docker

FROM base AS builder
WORKDIR /repo
COPY --from=pruner /repo/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
RUN pnpm turbo run build --filter=@altdrop/server
RUN pnpm deploy --filter=@altdrop/server --prod /out

FROM node:24-slim AS runner
WORKDIR /app
USER node
COPY --from=builder --chown=node:node /out .
ENV NODE_ENV=production
EXPOSE 8787
CMD ["node", "dist/server/index.js"]   # dist/public(SPA)を serveStatic で配信
```

`turbo prune --docker` により lockfile がサブセット化され、CI のレイヤキャッシュ(`cache-from: type=gha`)と噛み合う([cicd.md](./cicd.md) §2)。

---

## 11. テスト方針(Vitest 単体 + 統合)

方針: GCS 操作を **`StoragePort`** インターフェース(getInfo/readStream/openStream/save/list/listPrefixes/delete/deletePrefix/setMetadata/createResumableSession。`packages/storage`)に閉じ込め、unit はインメモリ実装、integration のみ fake-gcs-server。

| レイヤ | 対象 | 手法 |
|---|---|---|
| unit(純関数) | zip エントリ検証(zip slip パス表: `../x`, `/etc/passwd`, `a/../../x`, `C:\x`, symlink, 制御文字, 500 バイト超パス)、上限判定、重複エントリ後勝ち、単一トップ dir strip、index.html 必須判定(strip 後ルート)、siteId 形式、meta encode/decode(title の URI エンコード往復)、配信パス解決、期限計算(90 日上限) | テーブル駆動。**zip 安全検証は branch coverage 100% 必須** |
| unit(ハンドラ) | 管理 API 各ルート(認可: owner/admin/他人、409/404/410/413/503 系、CSRF ガード)、再デプロイ(state 検証・検証失敗時に既存サイト無傷・stale オブジェクト削除の diff) | `app.request()` + インメモリ StoragePort。IAP はローカル ES256 鍵ペア + `createLocalJWKSet` 注入で実 JWT 検証パスをテスト |
| unit(バッチ) | 期限切れ判定、state 遷移、412 スキップ、meta 最後削除の順序 | インメモリ StoragePort に precondition を実装し競合を再現 |
| integration(`test:integration`) | resumable セッション開始 → PUT → finalize 展開の一気通貫、precondition 実挙動、プレフィックス削除 | testcontainers-node で fake-gcs-server 起動。フィクスチャ zip(正常系 / 攻撃系)を同梱 |
| 型契約 | RPC の破壊的変更検知 | `turbo typecheck` が client 側で `AppType` を解決すること自体が契約テスト |

Playwright E2E は [cicd.md](./cicd.md) §5 を参照(`AUTH_MODE=emulate` + `/gcs-upload/*` プロキシ + fake-gcs-server が提供インターフェース)。

---

## Sources

- [Hono RPC Guide(メソッドチェーン / hcWithType / strict 必須)](https://hono.dev/docs/guides/rpc) / [hono - npm](https://www.npmjs.com/package/hono)
- [Cloud Run quotas(HTTP/1 32 MiB・タイムアウト最大 60 分)](https://docs.cloud.google.com/run/quotas)
- [IAP: Securing your app with signed headers(ES256 / iss / aud / JWKS)](https://docs.cloud.google.com/iap/docs/signed-headers-howto)
- [GCS quotas(custom metadata 8 KiB・オブジェクト名 1024 バイト)](https://docs.cloud.google.com/storage/quotas) / [Object metadata](https://docs.cloud.google.com/storage/docs/metadata) / [Request preconditions](https://docs.cloud.google.com/storage/docs/request-preconditions)
- [GCS resumable uploads(セッション URI の bearer 性)](https://docs.cloud.google.com/storage/docs/resumable-uploads)
- [fake-gcs-server(resumable Location: issue #1281 / CORS 不備: issue #1117)](https://github.com/fsouza/fake-gcs-server) / [gcs-browser-upload #13](https://github.com/QubitProducts/gcs-browser-upload/issues/13)
- [IAP cookie SameSite(Issue Tracker)](https://issuetracker.google.com/issues/203433641) / [Chrome sandbox SameSite=None cookies](https://privacysandbox.google.com/blog/sandbox-allow-same-site-none-cookies)
- [Node.js Releases(Node 24 = Active LTS)](https://nodejs.org/en/about/previous-releases) / [pnpm releases](https://releases.sh/pnpm/releases) / [Turborepo: Configuring tasks](https://turborepo.dev/docs/crafting-your-repository/configuring-tasks) / [Announcing TypeScript 7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/) / [Vitest Blog](https://vitest.dev/blog)
