import { useState } from 'react'

const FEEDBACK_MS = 2000

/**
 * Copy text and remember which one was copied for a moment. The confirmation
 * appears only after the clipboard accepted the text; a refusal calls onFail.
 */
export function useCopy(onFail: () => void) {
  const [copied, setCopied] = useState<string | null>(null)

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
    } catch (err) {
      console.error(err)
      onFail()
      return
    }
    setCopied(text)
    setTimeout(() => setCopied((current) => (current === text ? null : current)), FEEDBACK_MS)
  }

  return { copied, copy }
}
