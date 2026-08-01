---
description: Playwright E2E をローカル実行する(引数で --grep 絞り込み)
---

grep パターン(省略可): $ARGUMENTS

E2E テストを実行してください。

手順:

1. fake-gcs-server を起動する:
   ```
   docker compose -f compose.e2e.yaml up -d --wait
   ```
2. server をビルドする(E2E はビルド済み dist を起動する。Vite dev server は使わない):
   ```
   pnpm turbo run build --filter=@altdrop/server
   ```
3. E2E を実行する。引数があれば `--grep` で絞り込む:
   ```
   pnpm --filter @altdrop/e2e test:e2e              # 全件
   pnpm --filter @altdrop/e2e test:e2e -- --grep "<引数>"   # 絞り込み
   ```
4. 失敗した場合:
   - trace は `e2e/test-results/`、HTML レポートは `e2e/playwright-report/` にある
   - `pnpm --filter @altdrop/e2e exec playwright show-report` で確認できることを提示する
   - 失敗テストの内容を分析し、原因(アプリ側 / テスト側)を切り分けて報告する

注意: ブラウザ未インストールなら `pnpm --filter @altdrop/e2e exec playwright install chromium` を先に実行する。
