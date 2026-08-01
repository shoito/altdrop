# ADR-0016: Claude Code Action は AWS Bedrock 経由

- **ステータス**: 承認済み
- **日付**: 2026-08-01
- **関連**: [ADR-0018](./0018-wif-and-gitlab-flow.md)

## コンテキスト

PR の自動レビュー(`claude-review.yml`)と `@claude` メンション対応(`claude.yml`)に、公式の [anthropics/claude-code-action](https://github.com/anthropics/claude-code-action)(v1)を使う。

認証方法は Anthropic API キーを直接指定する方式と、AWS Bedrock / Google Vertex AI 経由の方式がある。API キー方式は `ANTHROPIC_API_KEY` を GitHub secret に置くことになり、**長期認証情報がリポジトリに残る**。altdrop は GCP を WIF、AWS を OIDC で認証して長期キーを一切置かない方針([ADR-0018](./0018-wif-and-gitlab-flow.md))なので、ここだけ例外を作ることになる。

## 決定

AWS Bedrock 経由で Claude Sonnet を利用する。`use_bedrock: "true"` + GitHub OIDC による IAM ロール assume(`aws-actions/configure-aws-credentials`)。`ANTHROPIC_API_KEY` は登録しない。

3P プロバイダ利用時の公式推奨に従い、**カスタム GitHub App**(Contents / Issues / Pull requests: Read & Write)を作成して `actions/create-github-app-token` でトークンを発行する。

AWS 側の初回セットアップ:

1. Bedrock で Claude モデルへのアクセスを有効化(利用リージョン。クロスリージョン推論を使う場合は対象リージョンすべて)
2. GitHub OIDC IdP を AWS IAM に登録(Provider: `token.actions.githubusercontent.com` / Audience: `sts.amazonaws.com`)
3. Bedrock 呼び出し権限を持つ IAM ロールを作成し、**このリポジトリ限定の trust policy** を設定 → ARN を secret `AWS_ROLE_TO_ASSUME` に登録
4. カスタム GitHub App を作成 → `APP_ID` / `APP_PRIVATE_KEY` を secret 登録

## 検討した代替案

| 代替案 | 却下した理由 |
|---|---|
| `ANTHROPIC_API_KEY` を GitHub secret に置く | 設定は最も簡単だが、長期キーがリポジトリのシークレットとして残り続ける。GCP は WIF、AWS は OIDC で長期キーを排除しているのに、ここだけ例外になる |
| Google Vertex AI 経由 | GCP に寄せる利点はあるが、この 2 ワークフローは GCP のデプロイ経路とは無関係で、既存の WIF 構成にそのまま相乗りできるわけでもない。課金統合先としてユーザーが Bedrock を選択 |
| 自動レビューを入れない | PR レビューの一次パスが人間だけになる。認可の破壊や zip 検証の緩和といった、この設計固有の観点を機械的にチェックする層が失われる |

## 結果

- 長期キーがどこにも保存されない。GCP は WIF、AWS は OIDC で統一され、「クラウドの長期キーシークレットは一切保存しない」という方針が例外なく成立する
- 課金が AWS Bedrock に統合される
- **受け入れたコスト: 初回セットアップが重い**。Bedrock のモデルアクセス有効化、AWS への OIDC IdP 登録、リポジトリ限定 trust policy を持つ IAM ロール作成、カスタム GitHub App 作成の 4 段階が必要で、いずれも手作業。Terraform 管理外の設定が増えた
- **モデル ID がプロバイダ依存になった**。Bedrock の Claude は `anthropic.` プレフィックス付きで、クロスリージョン推論プロファイルはさらに地域プレフィックスが付く(`us.anthropic.*`、東京リージョンなら `apac.` 系)。実際に使う推論プロファイル ID は Bedrock コンソールで確認して確定する必要があり、設計文書上は `<BEDROCK_MODEL_ID>` のまま残っている
- **AWS アカウントが altdrop の依存に加わった**。GCP だけで完結していた構成に、コードレビュー機能のためだけに別クラウドが入る。障害対応・請求・権限管理の対象が 2 クラウドになる
- ブランチ保護の必須チェックには含めない(参考情報の位置づけ)ため、Bedrock 側の障害でレビューが動かなくてもマージは止まらない。裏を返せば、レビューが静かに動いていない状態に気付きにくい
