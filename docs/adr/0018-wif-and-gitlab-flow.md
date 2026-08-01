# ADR-0018: GitHub→GCP 認証は WIF(SA impersonation)、GitLab Flow で main→dev / production→prd

- **ステータス**: 承認済み
- **日付**: 2026-08-01
- **関連**: [ADR-0015](./0015-environment-identifier-prd.md), [ADR-0016](./0016-claude-code-action-via-bedrock.md)

## コンテキスト

CI からイメージの push、Cloud Run のリビジョン更新、`terraform plan` / `apply` を行う必要がある。サービスアカウントの JSON キーを GitHub secret に置くと、**長期認証情報がリポジトリに残り**、ローテーションの運用が発生する。

環境は dev / prd の 2 つあり([ADR-0015](./0015-environment-identifier-prd.md))、「どのブランチがどの環境の認証情報に触れられるか」を強制する仕組みが要る。素直な案は WIF の `attribute_condition` で ref(ブランチ)を縛ることだが、これは動かない。**PR イベントの ref は `refs/pull/N/merge` になる**ため、`refs/heads/main` のようなブランチ条件と両立しない(レビュー指摘 5-2)。条件を厳しくすると PR での `terraform plan` が動かなくなり、緩めると縛りの意味がなくなる。

## 決定

**認証**: GitHub OIDC + Workload Identity Federation を **SA impersonation 方式**で統一する(`sa-deploy` / `sa-terraform`)。

- `attribute_condition` は `assertion.repository == "<org>/altdrop"`(自リポジトリ限定)のみとする
- **ブランチ→環境の強制は GitHub Environments** で担保する。deployment branch 制限(`dev` は main、`prd` は production)+ `prd` の required reviewers
- `google-github-actions/auth@v3` に `workload_identity_provider` + `service_account` + `token_format: access_token` を渡す

**ブランチ運用**: GitLab Flow。

```
feature/* ──PR──▶ main(= dev へ自動デプロイ)──昇格PR──▶ production(= prd へ自動デプロイ)
hotfix/*  ──PR──▶ production ──back-merge PR──▶ main
```

- 昇格は PR 方式(`gh pr create --base production --head main`)。merge は **merge commit**(squash しない)
- hotfix は production から切り、merge 後に **back-merge PR(production → main)を即座に作成**する
- **prd の `terraform plan` は昇格 PR 時のみ実行**する(Environment `prd-plan`)
- CI はイメージ差し替えのみ。サービス設定(env / CPU / memory / concurrency / timeout)は Terraform 管理(`ignore_changes[image]` を service / job 両方に設定)

## 検討した代替案

| 代替案 | 却下した理由 |
|---|---|
| SA キー JSON を GitHub secret に置く | 長期認証情報がリポジトリに残り、ローテーションの運用が発生する。漏えい時の影響も大きい |
| WIF の direct workload identity 方式(SA を介さない) | Docker login に使う `access_token` の取得が確実でない。impersonation 方式なら `token_format: access_token` が確実に取れる |
| WIF の `attribute_condition` でブランチ(ref)を縛る | PR イベントの ref が `refs/pull/N/merge` になるため、ブランチ条件と両立しない。PR での `terraform plan` が動かなくなる(レビュー指摘 5-2) |
| 全 PR で prd の `terraform plan` も実行する | prd の認証情報に触れる機会が全 PR に広がる。昇格 PR に限定することで露出を減らした |
| trunk-based / GitHub Flow(main のみ) | 「dev で検証してから prd」という段階が作れない。組織内ツールとはいえ、本番に直接出す構成は取らない |
| 昇格を squash merge で行う | main と production の履歴対応が崩れ、「production に何が入っているか」を差分で追えなくなる |

## 結果

- **クラウドの長期キーがリポジトリに一切存在しない**(GCP は WIF、AWS は OIDC — [ADR-0016](./0016-claude-code-action-via-bedrock.md))
- 権限が分離されている。`sa-deploy` は `run.developer` + `artifactregistry.writer`(リポジトリ単位)+ `serviceAccountUser` のみで、Terraform の広い権限(`sa-terraform`)とは別。CI のデプロイジョブがインフラを壊せない
- CI と Terraform の分担が明確(CI はイメージ、Terraform は設定)なので、二重管理による差異が発生しない
- **受け入れたコスト: ブランチ→環境の強制が GitHub Environments 側の設定に依存する**。WIF 側の条件はリポジトリ一致だけなので、**Environments の deployment branch 制限を外すと、原理的には別ブランチから prd の認証情報を引ける**。GitHub の設定 UI 上の 1 項目が境界になっている
- 昇格が PR 経由の 2 段階になり、リリースまでの手数が増える。昇格 PR は merge commit で入れる必要があるという運用ルールも人間が守る前提
- **prd の plan が昇格 PR 時のみ**なので、terraform の変更が prd でどうなるかは main へのマージ時点では見えない。dev の plan で代用しており、dev / prd の tfvars 差分に起因する問題は昇格 PR まで発覚しない
- hotfix は production から切って戻す必要があり、**back-merge を忘れると次のリリースで修正が消える**。手順として `/hotfix` コマンドに組み込んで緩和している
