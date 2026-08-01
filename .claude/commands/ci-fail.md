---
description: 直近の失敗した CI run のログを取得して原因分析・修正する
---

直近の失敗した GitHub Actions run を調査し、原因を修正してください。

手順:

1. 失敗 run を特定する:
   ```
   gh run list --limit 10
   ```
   (現在のブランチ/PR に対応する失敗 run を選ぶ。引数で run ID が指定されていればそれを使う: $ARGUMENTS)
2. 失敗ログを取得する:
   ```
   gh run view <run-id> --log-failed
   ```
3. 原因を分析し、以下を切り分ける:
   - コード起因(lint / typecheck / test / build の失敗)→ ローカルで再現(`pnpm lint` / `pnpm turbo run typecheck test build --affected`)して修正
   - E2E 起因 → `/e2e` の手順でローカル再現して修正(flaky の疑いがあれば trace を確認)
   - 一時要因(レジストリ障害・ネットワーク等)→ 修正不要。`gh run rerun <run-id>` を提案
4. コードを修正した場合はローカルで該当チェックが通ることを確認してから報告する

報告には「失敗したジョブ / 根本原因 / 修正内容(または rerun 提案)」を含めること。
