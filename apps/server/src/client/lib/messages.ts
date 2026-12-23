// User-facing copy for every failure the dashboard can surface.
//
// Rules: say what happened and what to do next, use words the person can act
// on (never an internal code or vocabulary), and never paste a raw exception
// into the sentence — those go to console.error instead.

const API_ERROR_MESSAGES: Record<string, string> = {
  // zip content rejections (shared with the browser-side pre-check)
  missing_index_html:
    'zip の中に index.html が見つかりません。サイトのトップ階層に index.html を含めてください(zip の中がフォルダ1つだけの場合は、そのフォルダの直下)。',
  empty_zip: 'zip の中にファイルが 1 つもありません。中身を確認して、もう一度お試しください。',
  too_many_entries:
    'ファイル数が上限の 5,000 を超えています。公開に不要なファイルを取り除いてから、もう一度お試しください。',
  file_too_large:
    '1 つのファイルが大きすぎます。そのファイルを軽くするか、外部に置いてリンクしてください。',
  total_too_large:
    '展開後の合計サイズが上限の 512 MiB を超えています。公開に不要なファイルを取り除いてから、もう一度お試しください。',
  symlink:
    'シンボリックリンクは公開できません。リンクをファイルの実体に置き換えてから、もう一度お試しください。',
  invalid_path:
    '公開できないファイル名が含まれています。そのファイルの名前を変更してから、もう一度お試しください。',
  zip_invalid:
    'zip として読み取れませんでした。別の方法で zip を作り直して、もう一度お試しください。',
  zip_too_large:
    'zip が上限の 100 MiB を超えています。公開に不要なファイルを取り除いてから、もう一度お試しください。',
  size_mismatch: 'アップロードの途中で内容が変わりました。もう一度お試しください。',
  zip_not_uploaded: 'アップロードが完了していません。もう一度お試しください。',

  // operation rejections
  not_active: 'このサイトは公開中ではありません。ページを再読み込みしてください。',
  busy: '公開処理が混み合っています。少し待ってから、もう一度お試しください。',
  forbidden: 'この操作を行う権限がありません。',
  not_found:
    'このサイトは見つかりませんでした。すでに削除されたか期限切れです。ページを再読み込みしてください。',
  conflict: '別の操作と重なりました。ページを再読み込みして、もう一度お試しください。',
  csrf_header_required: 'ページを再読み込みして、もう一度お試しください。',
  internal: 'サーバー側で処理を完了できませんでした。少し待ってから、もう一度お試しください。',
}

export const COPY_FAILED =
  'URL をコピーできませんでした。リンクを右クリックして、リンクのアドレスをコピーしてください。'

const GENERIC_FAILURE = '処理を完了できませんでした。少し待ってから、もう一度お試しください。'

/** Turn a server (or zip-plan) error code into a sentence written for a person. */
export function apiErrorMessage(code: string): string {
  const message = API_ERROR_MESSAGES[code]
  if (message) return message
  console.error(`unmapped error code: ${code}`)
  return GENERIC_FAILURE
}

/** An error whose message was written for a person and may be displayed as-is. */
export function userError(message: string): Error {
  return new Error(message, { cause: 'user' })
}

/**
 * Message to display for a thrown value: the carried one when it was written
 * for a person, otherwise `fallback` (the raw value goes to the console).
 */
export function userMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.cause === 'user') return err.message
  console.error(err)
  return fallback
}
