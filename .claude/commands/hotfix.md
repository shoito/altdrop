---
description: production から hotfix ブランチを作成し、修正 PR + back-merge PR までガイドする
---

hotfix の内容: $ARGUMENTS

production 環境の緊急修正を GitLab Flow の hotfix 手順で進めてください。

手順:

1. `git fetch origin production` で最新化し、production から hotfix ブランチを作成する:
   ```
   git switch -c hotfix/<短い説明> origin/production
   ```
2. 修正を実装する。必ずテストを追加/更新し、`pnpm lint && pnpm turbo run typecheck test --affected` が通ることを確認する
3. コミット(英語メッセージ)して push し、**production 向け** の PR を作成する:
   ```
   gh pr create --base production --head hotfix/<短い説明> \
     --title "Hotfix: <要約>" --body "<原因と修正内容>"
   ```
4. PR が merge されたら prd へ自動デプロイされる(Environment `prd` の承認あり)
5. **merge 後すぐに back-merge PR(production → main)を作成する**(dev への取り込み漏れ防止):
   ```
   gh pr create --base main --head production \
     --title "Back-merge: production -> main" \
     --body "Back-merge hotfix into main"
   ```

注意: back-merge を忘れると次のリリースで hotfix が消える(リグレッション)。手順 5 まで完了して初めて hotfix 完了とする。
