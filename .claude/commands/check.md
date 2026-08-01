---
description: lint / typecheck / test を実行し、すべて green になるまで修正ループする
---

品質チェックを実行し、失敗があれば修正してください。

手順:

1. 以下を実行する:
   ```
   pnpm lint
   pnpm turbo run typecheck test --affected
   ```
2. 失敗があれば原因を分析して修正する
   - lint(biome)の自動修正可能なものは `pnpm format` や `pnpm exec biome check --write .` を使ってよい
   - テスト失敗は場当たり的にテストを弱めず、実装かテストのどちらが正かを判断してから直す
3. 修正後に手順 1 を再実行する。**すべて green になるまで繰り返す**
4. 完了したら、実行したコマンドと修正内容の要約を報告する

注意: 無関係な箇所のリファクタや「ついで修正」はしない。
