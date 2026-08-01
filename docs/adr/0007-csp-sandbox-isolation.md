# ADR-0007: アップロードされたサイトを CSP sandbox で隔離する

- **ステータス**: 置き換え済み(→ [ADR-0008](./0008-separate-site-serving-origin.md))
- **日付**: 2026-08-01
- **関連**: [ADR-0006](./0006-path-based-public-urls.md), [ADR-0008](./0008-separate-site-serving-origin.md)

## コンテキスト

[ADR-0006](./0006-path-based-public-urls.md) でパス方式 `/s/{siteId}/` を選んだ帰結として、**アップロードされた任意の HTML/JS がダッシュボード・管理 API と同一オリジンで実行される**。IAP のセッション cookie はそのオリジンに対して付与されるため、誰かが投げ込んだサイトの JS が

```js
fetch('/api/sites/xxxxxxxxxxxxxxxxxxxx', { method: 'DELETE' })
```

を実行すれば、他人のサイトを削除できてしまう。組織内ツールとはいえ、アップロード者が意図せず(あるいは意図して)他人の状態を壊せる構造は放置できない。

制約は「ALB もワイルドカード証明書も追加しない」こと。これらを追加してよいならサブドメイン方式でオリジンを分けられるが、それは [ADR-0006](./0006-path-based-public-urls.md) で却下した固定費の復活を意味する。**使えるドメインは 1 枚**という前提の下で、追加インフラなしにこの穴を塞ぐ必要があった。

## 決定

`/s/*` の応答に CSP の `sandbox` ディレクティブを付与し、文書のオリジンを opaque にする。

```
Content-Security-Policy: sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads
```

**`allow-same-origin` は付けない**。これにより、サイトの文書は同一オリジンとして扱われなくなり、cookie 付きの同一オリジン fetch も storage アクセスも遮断される。

加えて 2 層目として、変更系 API(POST / PATCH / DELETE)に独自ヘッダ `x-altdrop-requested: 1` を必須化する(CSRF ガード)。opaque オリジンからのリクエストは CORS プリフライトを通せないため、この 2 層目も突破できない。

機能制約は仕様として明記し、ダッシュボードのヘルプに掲載する。救済のための解除オプションは設けない。

## 検討した代替案

| 代替案 | 却下した理由 |
|---|---|
| 何もしない(同一オリジンのまま公開する) | 誰かが上げた PoC の JS が、IAP cookie 付きで他人のサイトを削除・延長できる状態を放置することになる |
| サブドメイン方式でサイトごとにオリジンを分ける | ワイルドカード証明書 + 外部 ALB が必要になり、[ADR-0006](./0006-path-based-public-urls.md) で却下した固定費が復活する |
| 配信を別ドメインに分離する | この時点では「ドメインは 1 枚」を前提に置いていたため、選択肢として検討していない(この前提を疑ったことが [ADR-0008](./0008-separate-site-serving-origin.md) の転換点になった) |
| API 側で `Referer` / `Origin` ヘッダを見て弾く | 同一オリジンリクエストではこれらのヘッダを防御として頼れない。防御力は CSRF ヘッダと同程度で、サイト同士の storage 汚染は一切防げない |

## 結果

- 追加インフラゼロ、レスポンスヘッダ 1 つで同一オリジン攻撃面を閉じられる
- **受け入れたコスト**: opaque origin の文書では **fetch / XHR / WebSocket / Service Worker がすべて動かない**(`Origin: null` の CORS リクエストになり、altdrop の API も外部 API も応答を返せない)。**localStorage / sessionStorage も使えない**
- 一方で、IAP セッション cookie が HttpOnly + SameSite=None であるため、opaque origin 文書でも `<script>` / `<link>` / `<img>` などタグ由来のサブリソース読み込みは成立する(検証済み)
- この制約は実質的に「**JSON を fetch する SPA は altdrop 上で動かない**」ことを意味する

### 置き換えられた理由

altdrop の主目的は PoC・デモ・プレビューの共有であり、共有されるものの多くは API を fetch する SPA である。「投げ込んだサイトが動かない」はツールの存在理由そのものを壊す。制約の重さがユースケースと正面から衝突していることが後に判明した。

**この判断自体が誤りだったわけではない**。「ALB なし・ドメイン 1 枚」という当時の制約の下では、追加コストゼロで攻撃面を閉じられる唯一の手段だった。誤っていたのは前提の方で、「ドメインをもう 1 枚使ってよい」まで広げれば、**同じ追加コストゼロのまま、機能を壊さずに隔離できる**ことに気付いたのが転換点になった。配信オリジン分離([ADR-0008](./0008-separate-site-serving-origin.md))がこの決定を置き換える。
