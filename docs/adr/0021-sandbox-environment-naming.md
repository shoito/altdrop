# ADR-0021: 検証用の使い捨て環境は独立した env 名を持ち、ディレクトリごと gitignore する

- **ステータス**: 承認済み
- **日付**: 2026-08-02
- **関連**: [ADR-0020](./0020-iap-members-instead-of-workspace-domain.md)(IAP メンバー list 化)、[ADR-0001](./0001-single-cloud-run-service.md)(単一 Cloud Run サービス)

## コンテキスト

[ADR-0003](./0003-cloud-run-domain-mapping.md) のドメインマッピング × 直接 IAP は公式に検証されておらず、bootstrap 手順 8/9 の実測が採用可否のゲートになっている。この検証には本番相当のスタックを実際に立てる必要がある。

当初は `environments/dev` の `terraform.tfvars` を検証用プロジェクトに向ける案だった。しかしこれは壊れる。

`env` は 2 つの GCS バケット名を決めている。

| バケット | 定義 |
|---|---|
| `altdrop-${env}-tfstate` | `bootstrap/main.tf` |
| `altdrop-${env}-sites` | `modules/storage/main.tf` |

**GCS のバケット名は Google Cloud 全体でグローバル一意**である。検証用プロジェクトで `env = "dev"` のまま bootstrap すると、`altdrop-dev-tfstate` と `altdrop-dev-sites` をそのプロジェクトが恒久的に占有し、**将来の本物の dev プロジェクトが同じ名前を作れなくなる**。使い捨ての検証が、本番の命名規則を先に壊してしまう。

加えて `backend.tf` はコミット対象で、バケット名がハードコードされている。dev のディレクトリを検証に流用すると、backend の書き換えが作業ツリーに残り、誤ってコミットする経路ができる。

## 決定

検証用環境は **`env = "sandbox"`** という独立した値を持ち、`environments/sandbox/` に自分の `backend.tf`(`altdrop-sandbox-tfstate`)を持つ。`env` の validation を `["dev", "prd", "sandbox"]` に広げる。

**このディレクトリはディレクトリごと gitignore する。** 使い捨てであり、`project_id` / `project_number` / 管理者メール / `iap_members` といった特定環境の値しか差分がないため。

## 検討した代替案

| 代替案 | 却下した理由 |
|---|---|
| `environments/dev` の tfvars を検証プロジェクトに向ける | グローバル一意なバケット名 `altdrop-dev-*` を検証用プロジェクトが占有し、本物の dev が作れなくなる。加えてコミット対象の `backend.tf` を書き換える必要があり、誤コミットの経路ができる |
| `sandbox/` もコミットする(tfvars だけ gitignore) | 環境固有の値は既に tfvars 側に隔離されているので情報漏洩の観点では成立する。ただし使い捨ての個人環境をリポジトリの構成として固定する意味が薄く、消すときにコミットが要る |
| バケット名から `env` を外し、`project_id` を含める | グローバル一意性は確実に満たせるが、既存の `altdrop-{env}-*` 命名を全面的に変える大きな変更になる。まだデプロイしていない今なら可能だが、検証のためだけに本番の命名を変えるのは順序が逆 |
| 検証を諦め、本物の dev をいきなり立てる | 未検証の Preview 機能(ドメインマッピング)に本番相当の環境を賭けることになる。フォールバック(手順 10)へ倒れたときの手戻りが大きい |

## 結果

- `dev` / `prd` のバケット名が検証によって汚染されなくなった。検証環境は丸ごと捨てられる(バケットを消せば名前も解放される)
- `env` の validation が 3 値になり、タイポに対する防御はわずかに緩んだ。ただし列挙は維持しているので任意文字列よりは強い
- **gitignore した代償として、`modules/env-stack` の入力が変わっても `sandbox/` は自動で追随しない**。実際に [ADR-0020](./0020-iap-members-instead-of-workspace-domain.md) の `workspace_domain` → `iap_members` のような変更が起きると、追跡対象の dev / prd だけが更新され sandbox は取り残される。検証を再開するときは `dev/` からコピーし直すのが前提
- 検証で確認できるのは機構(ドメインマッピング × IAP・レイテンシ)までで、組織内限定の保証は対象外という [ADR-0020](./0020-iap-members-instead-of-workspace-domain.md) の制約はそのまま残る
