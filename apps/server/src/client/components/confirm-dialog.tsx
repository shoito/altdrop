import { type KeyboardEvent, useEffect, useId, useRef } from 'react'

interface ConfirmDialogProps {
  open: boolean
  /** Title of the site about to be deleted, named in the dialog body. */
  siteTitle: string
  /** An unfinished upload has no public URL to lose. */
  uploading: boolean
  onConfirm: () => void
  onCancel: () => void
}

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * Delete confirmation. Deletion is immediate and unrecoverable, so the dialog
 * names the site, says so, and repeats the row's verb on the confirm button.
 */
export function ConfirmDialog({
  open,
  siteTitle,
  uploading,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const headingId = useId()
  const bodyId = useId()

  // Move focus onto the heading when the dialog opens (not onto the
  // destructive button, which Enter would fire) and hand it back to the row's
  // delete button when it closes, so a keyboard user never loses their place.
  useEffect(() => {
    if (!open) return
    const invoker = document.activeElement
    headingRef.current?.focus()
    return () => {
      if (invoker instanceof HTMLElement) invoker.focus()
    }
  }, [open])

  if (!open) return null

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onCancel()
      return
    }
    if (e.key !== 'Tab') return
    // Keep Tab inside the dialog: nothing behind the backdrop is reachable.
    const items = [...(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])]
    const first = items[0]
    const last = items[items.length - 1]
    if (!first || !last) return
    const active = document.activeElement
    const inside = active instanceof HTMLElement && items.includes(active)
    if (e.shiftKey ? !inside || active === first : !inside || active === last) {
      e.preventDefault()
      ;(e.shiftKey ? last : first).focus()
    }
  }

  return (
    <div className="dialog-backdrop">
      <div
        ref={dialogRef}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={bodyId}
        onKeyDown={handleKeyDown}
      >
        <h2 ref={headingRef} id={headingId} className="dialog-title" tabIndex={-1}>
          サイトを削除
        </h2>
        <p id={bodyId}>
          「{siteTitle}」を削除します。
          {uploading
            ? 'アップロードは取り消され、もう一度ドロップし直す必要があります。'
            : '公開中の URL は今すぐ開けなくなり、元に戻せません。'}
        </p>
        <div className="dialog-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            キャンセル
          </button>
          <button type="button" className="btn btn-danger" onClick={onConfirm}>
            削除する
          </button>
        </div>
      </div>
    </div>
  )
}
