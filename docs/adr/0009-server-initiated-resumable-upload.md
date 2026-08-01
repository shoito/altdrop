# ADR-0009: アップロードはサーバー起点 resumable セッション

- **ステータス**: 承認済み
- **日付**: 2026-08-01
- **関連**: [ADR-0014](./0014-upload-limits.md)

## コンテキスト

**Cloud Run の HTTP/1 リクエスト上限は 32 MiB**(リクエストタイムアウトは最大 60 分)。zip の上限は 100 MiB([ADR-0014](./0014-upload-limits.md))なので、**zip をサーバー経由で受け取ることは構造的に不可能**。ブラウザから GCS へ直接書き込ませるしかない。

問題はその書き込みの認可をどう渡すか。バケットは `public_access_prevention = "enforced"` かつ uniform bucket-level access で、匿名の書き込みは一切できない。

さらに、ローカル開発と E2E は fake-gcs-server を使う。本番で成立する仕組みがエミュレータでも動くとは限らず、実際に fake-gcs-server には既知の制約がある。

- **CORS / preflight 対応が不完全**(issue #1117)。実ブラウザからの直 PUT が失敗する
- resumable セッションの `Location` が到達不能な URL になる(issue #1281)。`-external-url` / `-public-host` の指定が必須

## 決定

サーバー起点の GCS resumable セッション方式を採用する。

1. `POST /api/sites` でサーバーが自身の SA 資格情報で resumable upload セッションを開始し、セッション URI をブラウザに返す。書込先は `staging/{siteId}/site.zip` **固定**。セッション開始時に `origin: PUBLIC_ORIGIN` を指定し、`x-upload-content-length: zipBytes` で宣言サイズを渡す(バケットの CORS 設定は Terraform 側にもフォールバックとして置く)
2. ブラウザは署名不要でセッション URI へ **8 MiB チャンクを PUT**(`Content-Range` 付き。308 応答の `Range` ヘッダで再開位置を確認し、失敗チャンクを再送)
3. `POST /api/sites/:siteId/finalize` でサーバーが実サイズを再検証し(超過は 413)、zip を検証・展開する

**ローカル / E2E は Hono のプロキシルート `/gcs-upload/*` 経由を「正」とする**。このルートは `AUTH_MODE=emulate` のときだけ登録され、本番には存在しない。emulate 時は実セッション URI をプロセス内 Map(`siteId → sessionUri`)に保持し、`uploadUrl` としては相対パス `/gcs-upload/{siteId}` を返す。

## 検討した代替案

| 代替案 | 却下した理由 |
|---|---|
| サーバー経由の multipart アップロード | Cloud Run の HTTP/1 32 MiB 上限に当たる。100 MiB の zip は物理的に通らない |
| 署名付き URL(V4)によるブラウザ直アップロード | ブラウザからの再開制御が粗い(resumable セッションは再開手順が仕様として定義されている)。加えて fake-gcs-server との相性が悪く、ローカル / E2E で同じ経路を再現しにくい |
| ローカルでも実ブラウザから fake-gcs-server へ直 PUT | fake-gcs-server の CORS / preflight 対応が不完全(既知 issue #1117)で失敗する。プロキシ経由なら CORS が発生しない |
| zip を分割してサーバー経由で受け、サーバー側で結合 | 32 MiB 制限は回避できるが、結合・再送・冪等性をすべて自作することになる。resumable upload が仕様として提供しているものを再実装する意味がない |

## 結果

- 100 MiB までのアップロードが、再開可能かつ進捗表示付きで成立する
- 署名を生成しないため、`sa-server` に SignBlob 系の権限を持たせる必要がない
- **受け入れたコスト: セッション URI は bearer トークン相当**。保持者は追加認証なしで書き込める(GCS 公式仕様)。TLS 必須・**ログ出力禁止**・レスポンス以外に露出させないという扱いを規約として置き、漏えい時の実害を限定するために書込先を `staging/{siteId}/site.zip` に固定し、`staging/` に age=1d のライフサイクルを掛けている。それでも「URI を知る者は staging に書ける」という穴は残る
- **ローカル / E2E と本番でアップロード経路が違う**。本番は GCS への直 PUT、ローカルは Hono プロキシ中継。プロキシルートは本番では登録すらされないため、**本番経路の CORS まわりは E2E では検証できない**。ここは bootstrap の手動確認に委ねている
- アップロードが「作成 → PUT → finalize」の 3 段階になり、途中で放棄されると `state=uploading` の meta と staging の zip が残る。batch の 24h GC がこれを回収する前提の設計になった([ADR-0013](./0013-expiry-batch-deletion.md))
- fake-gcs-server の起動オプション(`-external-url` / `-public-host`)が必須の設定として compose ファイルに焼き付いた。値を誤るとセッション URI が到達不能になり、原因が分かりにくい形で失敗する
