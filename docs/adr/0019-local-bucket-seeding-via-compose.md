# ADR-0019: ローカルエミュレータのバケットは compose の起動コマンドで用意する

- **ステータス**: 承認済み
- **日付**: 2026-08-02

## コンテキスト

`docker compose up -d gcs && pnpm dev` で起動したローカル環境で、サイト一覧 API が常に 500 を返す。原因は fake-gcs-server 上にバケット `altdrop-local-sites` が存在しないこと。

- fake-gcs-server は**起動時に `-data`(= `/data`)配下のディレクトリを走査してバケットを作る**。バケットを事後に作るフラグは無い。`compose.yaml` は `./.local/gcs-data:/data` を bind mount するが、`.local/` は gitignore 対象なので clone 直後は空で、バケットが 1 つも無い状態で立ち上がる
- `GcsStorage.list('meta/')` が GCS の生の `ApiError(404)` を投げ、共通 `onError` が汎用の `500 {"error":"internal"}` に落とす。UI には「サイト一覧を読み込めませんでした」の固定バナーが出るだけで、リロードしても直らない。開発者に残る手がかりはサーバーログの生スタックのみ
- E2E は Playwright の `globalSetup` が `POST /storage/v1/b` でバケットを作るため通っていた。**同等の仕組みがローカル開発だけ抜けていた**
- dev / prd のバケットは Terraform(`modules/storage`)が作る。バケットのライフサイクル管理はアプリケーションの責務ではない

## 決定

`compose.yaml` の gcs サービスの entrypoint を `/bin/sh -c` で上書きし、`mkdir -p /data/altdrop-local-sites && exec /bin/fake-gcs-server ...` として本体を起動する。サービスは増やさず、アプリケーションコードにも手を入れない。

環境ごとの「バケットは誰が作るか」は次のとおり:

| 環境 | 作る主体 |
|---|---|
| ローカル(compose) | gcs サービスの起動コマンド(本 ADR) |
| E2E | `e2e/global-setup.ts` の `POST /storage/v1/b`(実行ごとに空から始めるため) |
| integration test | testcontainers 上で SDK の `createBucket()` |
| dev / prd | Terraform `modules/storage`(infrastructure.md §5) |

## 検討した代替案

| 代替案 | 却下した理由 |
|---|---|
| init サービス(busybox)+ `depends_on: condition: service_completed_successfully` | サービスとイメージが 1 つずつ増え、起動が毎回 ~0.6 秒延びる。`depends_on` は `restart` / `start` では評価されないので、`.local/` を消した後の `docker compose restart gcs` でバケットが復活しない。標準 Compose 仕様を完全実装しない環境(Apple Container 等)でも動かない |
| サーバー起動時に `STORAGE_EMULATOR_HOST` があればバケットを自動作成する | ローカル専用の分岐が本番の起動パスに入る。バケット作成は dev / prd では Terraform の責務であり、責務境界を曖昧にする |
| `predev` スクリプトで `e2e/global-setup.ts` 相当の `POST /storage/v1/b` を叩く | ローカルと E2E で作成処理を共有できるが、`pnpm dev` を経由しない `docker compose up -d`(本番同等スタック)が救われない。compose 単独で完結する方を採った |
| README に手動 `curl -XPOST /storage/v1/b` 手順を追記するだけ | 新規開発者が毎回同じ 404 を踏む。自動化されていない手順は守られない |
| `GcsStorage.list()` の 404 を「バケットが無い」と分かるエラーに変換する | 診断は楽になるが、セットアップが壊れている事実は変わらない。根本原因の解決ではない |

## 結果

- clone 直後でも `docker compose up -d gcs && pnpm dev` がそのまま動く。`up` / `start` / `restart` のどれでも `mkdir` が走るので、`.local/gcs-data` を消してもコンテナを起こし直すだけで復旧する
- バケット作成の責務が「ローカル = compose / dev・prd = Terraform」に揃い、アプリケーションコードはどちらの環境でもバケットの存在を前提にできる
- 受け入れたコスト: entrypoint を上書きするため、イメージ側の `ENTRYPOINT`(`/bin/fake-gcs-server -data /data`)を compose に書き写している。イメージは `:latest` 追従なので、上流がバイナリのパスや `-data` の既定を変えると壊れる
- 受け入れたコスト: バケット名 `altdrop-local-sites` が `compose.yaml` 内にリテラルで 2 箇所(`GCS_BUCKET` と mkdir パス)現れる。`.env.example` にも同じ値があり、片方だけ変えると同じ 404 が再発する
- 残存リスク: `GcsStorage.list()` は 404 をそのまま投げるので、**dev / prd でバケット名の変更や IAM の欠落が起きても同じ無情報な 500 になる**。ローカルの再発は本 ADR で潰したが、本番側の診断しづらさは手つかずのまま
- 残存リスク: `apps/batch` の `dev:cleanup` をローカル実行する経路は compose を通らないため、バケット未作成のまま叩くと同じ 404 でクラッシュする(gcs コンテナを先に起動していれば問題ない)
