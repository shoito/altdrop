# ADR-0003: 独自ドメインは Cloud Run ドメインマッピング(Preview リスク受容)

- **ステータス**: 承認済み
- **日付**: 2026-08-01
- **関連**: [ADR-0001](./0001-single-cloud-run-service.md), [ADR-0002](./0002-direct-iap-on-cloud-run.md), [ADR-0008](./0008-separate-site-serving-origin.md)

## コンテキスト

[ADR-0001](./0001-single-cloud-run-service.md) で外部 ALB を廃止した結果、独自ドメインを付ける手段は Cloud Run のドメインマッピングだけになった。しかしこの機能には無視できない事実がある。

- 公式ドキュメントが **Preview** と明記し、「**本番ワークロードには非推奨**」と書いている。GA 時期は未定
- **一部リージョンで高レイテンシ**の報告があり、**asia-northeast1(本プロジェクトのリージョン)が含まれる**
- **ドメインマッピング + Cloud Run 直接 IAP の組合せは公式に検証記述がない**([ADR-0002](./0002-direct-iap-on-cloud-run.md))

これを避けようとすると「独自ドメインを諦めて `run.app` URL を使う」か「ALB を戻して固定費を復活させる」の二択になり、どちらも設計の前提を壊す。

## 決定

Cloud Run ドメインマッピング(Preview)を採用する。Preview であることのリスクは**ユーザーが承知の上で受容**した。

- 前提: Google Search Console でベースドメインの所有権を TXT レコードで確認し、**sa-terraform を確認済み所有者として追加**する
- 証明書は Google 管理(自動発行・無料)
- bootstrap 手順(infrastructure.md §10)に検証ステップを**必須**で組み込む: ①マッピングドメイン経由で IAP サインインが完走してダッシュボードが表示されること ②マッピングドメイン経由の TTFB が `run.app` 直と比べて許容範囲(目安 +200ms 以内)であること
- **段階的フォールバック**を設計に含める:
  1. 問題が出たら当面 `https://altdrop-xxxx.a.run.app`(デフォルト URL)を正 URL として運用する。直接 IAP は `run.app` URL にも適用されるため機能は同一で、URL の見た目だけが劣化する
  2. 恒久対応が必要になったら**外部 ALB(serverless NEG)を追加**する。単一サービスなので URL マップは default 1 本で済み、IAP は Cloud Run 側のまま維持できる

## 検討した代替案

| 代替案 | 却下した理由 |
|---|---|
| 外部 ALB + Google 管理証明書で独自ドメインを付与 | 転送ルールの固定費 約 $18.25/月/環境(2 環境で約 $36.5/月)が復活し、[ADR-0001](./0001-single-cloud-run-service.md) の削減効果を丸ごと打ち消す。フォールバック②としてのみ残す |
| `run.app` デフォルト URL をそのまま正 URL にする | 費用ゼロで確実に動くが、共有 URL が `altdrop-xxxx.a.run.app` になる。さらに `run.app` では 2 つ目のドメインを用意できないため、[ADR-0008](./0008-separate-site-serving-origin.md) の配信オリジン分離が成立しない。フォールバック①としてのみ残す |
| ドメインマッピングが GA になるまで待つ | GA 時期が未定。待つ間サービスを出せない |

## 結果

- LB なしで `altdrop.<domain>`(ダッシュボード)と `altdrop-sites.<domain>`(サイト配信)の 2 ドメインを付与でき、証明書も無料・自動更新される
- **Preview 機能の上に本番を乗せている**。仕様変更・機能廃止・SLA なしを受け入れた。プロダクトの前提が Google 側の都合で崩れうる
- asia-northeast1 で高レイテンシの報告があるため、**体感速度が `run.app` 直より劣化する可能性がある**。これを検知するために Cloud Monitoring の p95 レイテンシアラートがドメインマッピングの劣化検知を兼ねている([ADR-0017](./0017-monitoring-without-uptime-checks.md))
- 直接 IAP との併用が公式未検証のため、**bootstrap の IAP サインイン検証が採用可否の最終ゲート**になる。ここで落ちれば設計の前提が崩れ、その場でフォールバックに入る
- DNS 反映 + 証明書プロビジョニングに**最大 24h 程度かかりうる**。初回構築やドメイン変更のリードタイムが読めない
- ドメイン所有権確認という手作業(Search Console での TXT 確認 + sa-terraform の所有者追加)が bootstrap に残る。ここだけは Terraform で完結しない
