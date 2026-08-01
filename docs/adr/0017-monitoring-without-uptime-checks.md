# ADR-0017: 監視は Cloud Monitoring → Slack、外形監視は行わない

- **ステータス**: 承認済み
- **日付**: 2026-08-01
- **関連**: [ADR-0002](./0002-direct-iap-on-cloud-run.md), [ADR-0013](./0013-expiry-batch-deletion.md)

## コンテキスト

[ADR-0002](./0002-direct-iap-on-cloud-run.md) で Cloud Run 直接 IAP + Google 管理 OAuth クライアントを採用した結果、**プログラマティックアクセスが公式に不可能**になった。この帰結として、

- Cloud Monitoring の **uptime check(外形監視)が IAP を通過できない**
- デプロイ後の **ID トークンによるスモーク curl ができない**

つまり「外から叩いて生きているか確かめる」という、最も基本的な監視手段が構造的に存在しない。

一方 [ADR-0013](./0013-expiry-batch-deletion.md) では、Custom-Time ライフサイクルによるセーフティネットを不採用にしたため、**期限切れサイトの削除は日次 batch 1 本に依存する**構成になった。batch が静かに落ち続けることを検知できなければ、ストレージが増え続ける。

## 決定

外形監視(uptime check)は行わない。Cloud Monitoring のメトリクス / ログベースで 3 つのアラートを設定し、**Slack** チャネルへ通知する。

| アラート | 条件 | 意図 |
|---|---|---|
| **batch 実行失敗** | `run.googleapis.com/job/completed_execution_count`(result=failed)> 0 | 期限切れ削除の唯一の防衛線。**最重要** |
| 5xx 率 | service `altdrop` の 5xx レスポンス比率 > 5%(5 分) | 障害検知 |
| レイテンシ | p95 > 5s(10 分) | ドメインマッピング([ADR-0003](./0003-cloud-run-domain-mapping.md))のレイテンシ劣化検知を兼ねる |

デプロイ成功の判定は `deploy-cloudrun@v3` による新リビジョンの Ready 待ち(startup probe `/healthz` 通過)まで。**リリース後の一次確認は人間がブラウザで dev / prd を開く**。

`/healthz` は Cloud Run の probe 専用として扱う(プローブは ingress を経由しないため IAP の影響を受けない)。外部からの死活確認には使わない。

## 検討した代替案

| 代替案 | 却下した理由 |
|---|---|
| IAP 保護下で Cloud Monitoring の uptime check を使う | Google 管理 OAuth クライアントではプログラマティック認証が公式に不可([ADR-0002](./0002-direct-iap-on-cloud-run.md))。実現不能 |
| IAP を除外するヘルスチェック用の公開パスを作る | 外部から到達できるパスを IAP の外に出すことは、境界そのものに穴を開けることになる。「組織外からは一切アクセス不可」という要件に反する |
| 外部の監視 SaaS(Pingdom 等)を使う | 同じ理由で IAP を通過できない。IAP を通過できるならそれは組織外からアクセスできるということ |
| PagerDuty / メール通知 | ユーザーが通知先として Slack を指定 |

## 結果

- 追加コストなし(Monitoring / Logging は無料枠内想定)。障害の検知経路が Slack 1 箇所に集約される
- 監査ログ(削除 / 延長 / 再デプロイの構造化 JSON)と合わせて、Cloud Logging 上で「誰がいつ何をしたか」を追跡できる
- **受け入れたコスト: サービスが外から見て応答するかを継続的に確認する手段がない**。リクエストが来なければメトリクスも出ないため、「誰もアクセスしていない間に壊れていた」ケースは**次のアクセスまで検知できない**。5xx 率アラートはトラフィックがあって初めて機能する
- **batch 失敗アラートが期限削除の唯一の防衛線**になった([ADR-0013](./0013-expiry-batch-deletion.md) で二重化を諦めたため)。このアラートの通知先が壊れている、あるいは誰も Slack を見ていない状態は、期限切れサイトが黙って残り続けることを意味する。**このアラートだけは死んでいないことを定期的に確認する必要がある**
- Slack 通知チャネルは、**環境プロジェクトごとに初回だけ Cloud Monitoring コンソールで Slack ワークスペース連携(OAuth)を手作業で行う**必要がある。未連携のまま `terraform apply` するとチャネル作成が失敗する。完全な Infrastructure as Code にはならない
- p95 > 5s のレイテンシアラートは finalize の長時間処理(zip 展開)と干渉しうる。パスによる除外は検討事項として残っている
