# ADR-0008: サイト配信を別オリジンに分離する

- **ステータス**: 承認済み
- **日付**: 2026-08-01
- **関連**: [ADR-0003](./0003-cloud-run-domain-mapping.md), [ADR-0006](./0006-path-based-public-urls.md), [ADR-0007](./0007-csp-sandbox-isolation.md)(この ADR が置き換えた)

## コンテキスト

[ADR-0007](./0007-csp-sandbox-isolation.md) の CSP `sandbox` は隔離としては有効に働いていたが、opaque origin の帰結として **fetch / XHR / WebSocket / Service Worker / localStorage がすべて使えない**。altdrop が共有対象として想定している PoC・デモの多くは API を fetch する SPA であり、この制約は主目的そのものを壊す。

隔離を維持したまま機能を取り戻す方法を探すと、前提の一つが動かせることに気付く。「使えるドメインは 1 枚」は本当の制約ではなかった。

- **同一の Cloud Run サービスに複数のドメインマッピングを向けられる**([ADR-0003](./0003-cloud-run-domain-mapping.md))。ドメインが増えても証明書は Google 管理のままで、費用は増えない
- Cloud Run に届くリクエストの `Host` ヘッダを見れば、**アプリ側でオリジンを振り分けられる**。ALB もワイルドカード証明書も要らない

つまり、ドメインをもう 1 枚使うだけで、追加コストゼロのまま「アップロードされたサイト」と「ダッシュボード / API」を別オリジンにできる。

## 決定

サイト配信を別オリジンに分離する。CSP `sandbox` は使わない(`/s/*` に CSP は付けない)。

- **同一の Cloud Run サービス**に 2 つのドメインマッピングを向ける: `altdrop.<domain>`(`PUBLIC_ORIGIN`)と `altdrop-sites.<domain>`(`SITES_ORIGIN`)
- `originRouting` ミドルウェアがリクエストの `Host` と `SITES_ORIGIN` の host(ポート含む)を比較して振り分ける
  - **ダッシュボードオリジン**: SPA・`/api/*`・`/gcs-upload/*`(emulate 時)を提供。`/s/*` は `308` で配信オリジンへリダイレクト
  - **配信オリジン**: `/s/{siteId}/*` のみ提供。`/api/*` と SPA は `404`
- `SiteSummary.url` は配信オリジンの絶対 URL(`${SITES_ORIGIN}/s/{siteId}/`)。SPA の「開く」「コピー」はこれをそのまま使う
- ローカル / E2E は 1 プロセスが 2 ポート(`PORT` / `SITES_PORT`)を listen して同じ判定を通す。ポートが違えばブラウザ上も別オリジン扱いになるため、本番と同じ隔離特性でテストできる

## 検討した代替案

| 代替案 | 却下した理由 |
|---|---|
| CSP `sandbox` を継続する([ADR-0007](./0007-csp-sandbox-isolation.md)) | opaque origin により fetch / localStorage / Service Worker が動かず、PoC 共有という主目的を壊す |
| サブドメイン方式 `{siteId}.<sites-domain>`(サイトごとに 1 オリジン) | 隔離としては完全だが、ワイルドカード証明書 + 外部 ALB が必要で 約 $18.25/月/環境の固定費が復活する。サイト同士の隔離のためにそこまで払う理由が、組織内の全員が全サイトを閲覧できる前提のツールにはない |
| 配信専用の Cloud Run サービスをもう 1 つ立てる | オリジンは分かれるが、デプロイ対象とイメージが 2 つになり [ADR-0001](./0001-single-cloud-run-service.md) の単一サービス構成を崩す。Host 振り分けなら同一サービスのまま実現できる |
| オリジンは分けず、API 側で CORS を明示的に拒否する | 同一オリジンのままでは CORS の出番自体がなく、防御として成立しない |

## 結果

- **アップロードされたサイトで fetch / XHR / WebSocket / localStorage / Service Worker が普通に動く**。PoC 共有というユースケースが本来の形で成立するようになった
- 隔離は維持されている。サイトの JS はダッシュボード / API に対して**クロスオリジン**であり、API は CORS 応答を一切返さないため cookie 付きでもレスポンスを読めない。変更系 API は `x-altdrop-requested: 1` を必須とするためプリフライトが通らず、IAP cookie は HttpOnly で JS から読めない
- ローカル / E2E がポート違いで本番と同じ隔離特性を再現できるため、オリジン分離の挙動(308 リダイレクト・配信オリジンでの 404)を E2E で検証できる
- **受け入れたリスク: サイト同士は同一オリジンを共有する**。サイト A の JS はサイト B のコンテンツを読め、storage を汚せる。組織内の全員がどのサイトも URL で閲覧できる前提のため実害は小さいと判断した。サイトごとの完全隔離が必要になったら、`{siteId}.<sites-domain>` のワイルドカード方式(ワイルドカード証明書 + ALB)へ移行する
- **IAP サインインがドメインごとに 1 回ずつ必要になる**(初回のみ、以後は cookie で維持)。ユーザーから見れば「ダッシュボードにログインしたのに、公開 URL を開いたらもう一度サインインを求められる」という体験になる
- ドメインマッピングが 2 枚になり、Preview 機能への依存([ADR-0003](./0003-cloud-run-domain-mapping.md))が倍になった。DNS レコードも 2 本必要(所有権確認はベースドメインに対して 1 回で足りる)
- アプリに Host 依存の分岐が入った。`PUBLIC_ORIGIN` / `SITES_ORIGIN` / `SITES_PORT` の設定ミスが配信の全断につながる。`SITES_ORIGIN` 未設定は起動時エラー、`SITES_PORT` 未設定だとローカルで公開サイトを開けない、`SITES_PORT` を `NODE_ENV=production` で指定すると起動時エラー、という形で守っている
