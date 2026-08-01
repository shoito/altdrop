---
description: Cloud Run の即時切り戻し手順を対話的に案内する(実行は人間)
---

デプロイ済みリビジョンの切り戻しをガイドしてください。**あなた(Claude)は変更系コマンドを実行しない**。読み取り系で情報を集め、実行コマンドを組み立てて人間に提示する。

手順:

1. 対象環境(dev / prd)を確認する
2. リビジョン候補を提示する(読み取りのみ):
   ```
   gcloud run revisions list --service altdrop --region asia-northeast1 \
     --sort-by="~metadata.creationTimestamp" --limit 5
   ```
   ※ gcloud の project が対象環境のものか確認すること
3. 戻し先リビジョンを人間に選んでもらい、rollback.yml の実行コマンドを提示する:
   ```
   gh workflow run rollback.yml -f environment=<dev|prd> -f revision=<リビジョン名>
   ```
   (revision 省略時は 1 つ前のリビジョンに戻る。prd は Environment 承認が掛かる)
4. 実行後の必須フォローアップを必ず伝える:
   - production に revert PR を出してコードと稼働リビジョンを一致させる
   - revert デプロイ後にトラフィックを `--to-latest` へ戻す(固定のまま放置すると以後のデプロイが反映されない)
   - batch(Cloud Run Jobs)はトラフィック概念がないため、旧 SHA タグでの `gcloud run jobs update --image` で切り戻す(これも CI/人間が実行)

注意: デプロイ「失敗」の場合は切り戻し不要(startup probe 不通過なら旧リビジョンが稼働継続)。切り戻しが必要なのは「デプロイ成功後に不具合が発覚した」場合のみ。
