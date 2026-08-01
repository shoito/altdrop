# ADR-0014: アップロード上限を zip 100 MiB / 展開後 512 MiB / 5,000 ファイルに絞る

- **ステータス**: 承認済み
- **日付**: 2026-08-01
- **関連**: [ADR-0001](./0001-single-cloud-run-service.md), [ADR-0009](./0009-server-initiated-resumable-upload.md)

## コンテキスト

静的サイト共有ツールに上限がないと、動画置き場・バックアップ置き場として使われる。altdrop は「期限付きの共有」が前提で、恒久的な大容量保管は非目標に置いている。

同時に、上限は **zip 展開のリソース設計に直結する**。展開は staging の zip を `/tmp/{siteId}.zip` へストリームダウンロードしてから yauzl で開くが、**Cloud Run gen2 の `/tmp` はメモリバック**なので、zip のサイズがそのままインスタンスのメモリ要求になる。上限を決めないとサービスの memory / cpu / timeout を決められない。

ファイル数も別途効いてくる。展開後のアップロードは `p-limit 8` の並列で行うため、小さいファイルが数万個ある zip は timeout 900s を所要時間で食い潰す。

## 決定

上限を以下に固定する。定数は `packages/shared/src/limits.ts` に集約し、server・SPA・E2E がすべてそこから import する。

```ts
export const MAX_ZIP_BYTES          = 100 * 1024 * 1024        // 100 MiB
export const MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024        // 512 MiB
export const MAX_FILE_COUNT         = 5_000
export const MAX_SINGLE_FILE_BYTES  = 100 * 1024 * 1024        // 100 MiB
export const MAX_ENTRY_PATH_BYTES   = 500  // GCS オブジェクト名上限 1024 バイトから prefix 分を控除
```

- `POST /api/sites` の時点で `zipBytes > MAX_ZIP_BYTES` は **413**。クライアントも投下直後に事前チェックして早期エラーにする
- finalize でも staging の実サイズを再検証(超過は 413)。GCS 側でも `x-upload-content-length` により宣言サイズ超過の PUT が拒否される([ADR-0009](./0009-server-initiated-resumable-upload.md))
- central directory 宣言の `uncompressedSize` 累計だけでなく、**展開中の実 inflate バイト数も計数**して宣言値超過で即 abort する(ヘッダ詐称型 zip bomb 対策)
- **1 件でも違反があれば zip 全体を拒否する**。部分的な公開はしない

## 検討した代替案

| 代替案 | 却下した理由 |
|---|---|
| 上限を設けない | 誤用を抑止できないうえ、展開のメモリ要求に上限がなくなるため Cloud Run のインスタンスサイズを決められない |
| より緩い上限(旧案は memory 4Gi 前提) | サービスの memory を 4Gi にすれば大きい zip も扱えるが、その設定が全リクエストに適用され続ける。zip 上限を 100 MiB に絞ったことで **memory 2Gi に下げられた** |
| サイズだけ制限してファイル数は無制限にする | 小さいファイルが数万個ある zip は、展開後アップロード(p-limit 8)の所要時間で timeout 900s を食い潰す。件数の上限が別途必要 |
| 上限超過分を切り捨てて部分的に公開する | 「一部だけ動くサイト」が生まれ、ユーザーから原因が見えない。1 件でも違反したら全体を拒否する方が理解しやすい |

## 結果

- 展開の最悪ケースが計算できるようになり、**memory 2Gi / cpu 2 / concurrency 16 / timeout 900s + 展開セマフォ同時 2 件**という設定に根拠が与えられた([ADR-0001](./0001-single-cloud-run-service.md) の単一サービス構成では、この設定が全機能に適用される)
- 動画置き場化などの誤用を抑止できる
- **受け入れたコスト: 上限を超える正当なサイトは扱えない**。画像を多く含むドキュメントサイトや、アセットの重いデモは 512 MiB / 5,000 ファイルに当たりうる。例外的に緩める仕組みは提供せず、拒否される
- `MAX_ENTRY_PATH_BYTES = 500` は GCS のオブジェクト名上限 1024 バイトから `sites/{siteId}/` の prefix 分を控除した値。**深いディレクトリ構造を持つサイトが、理由の分かりにくいエラーで落ちる**可能性がある
- 上限値が `packages/shared` にあるため、変更するとサーバー・クライアント・E2E がまとめて追随する。逆に言えば「**本番だけ緩める**」ことはできない。環境ごとに違う上限を持たせたくなったら、この集約を崩すところから始まる
- 上限判定は zip 安全検証パイプラインの一部として実装され、branch coverage 100% を必須としている。上限値の追加・変更はテストの追随を強制される
