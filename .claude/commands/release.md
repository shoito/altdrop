---
description: main → production の昇格 PR を作成する(GitLab Flow のリリース手順)
---

main を production へ昇格するリリース PR を作成してください。

手順:

1. `git fetch origin main production` で最新化する
2. `git log origin/production..origin/main --oneline` で差分コミットを取得する
   - 差分がなければ「リリース対象なし」と報告して終了
3. 差分コミットを機能単位で要約する(コミットハッシュ付き一覧も残す)
4. 昇格 PR を作成する:
   ```
   gh pr create --base production --head main \
     --title "Release: <日付 or 要約>" \
     --body "<変更サマリ + 差分コミット一覧>"
   ```
5. 作成した PR の URL を提示し、以下を伝える:
   - merge は **merge commit** で行う(squash しない — main と production の履歴対応を保つため)
   - merge 後は prd へ自動デプロイされる。Environment `prd` の required reviewers 承認が最終ゲート

注意: production への直接 push は禁止。必ずこの PR 方式で昇格する。
