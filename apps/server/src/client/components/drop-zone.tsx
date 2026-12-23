import { type DragEvent, useEffect, useRef, useState } from 'react'
import { collectDroppedFiles, collectInputFiles, type DroppedFile, isHtmlFile } from '../lib/zip'

interface DropZoneProps {
  disabled: boolean
  onFolder: (files: DroppedFile[]) => void
  onZip: (file: File) => void
  onHtml: (file: File) => void
  onError: (message: string) => void
}

// DnD + fallback inputs (<input webkitdirectory> and a zip / HTML picker).
// A lone .zip or .html is a complete site by itself; anything else is treated
// as folder content and zipped in the browser.

export function DropZone({ disabled, onFolder, onZip, onHtml, onError }: DropZoneProps) {
  const [over, setOver] = useState(false)
  const dirInput = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  // A drop that misses the zone would make the browser open the file and throw
  // the dashboard (and any upload in progress) away.
  useEffect(() => {
    const ignore = (e: Event) => e.preventDefault()
    window.addEventListener('dragover', ignore)
    window.addEventListener('drop', ignore)
    return () => {
      window.removeEventListener('dragover', ignore)
      window.removeEventListener('drop', ignore)
    }
  }, [])

  /** Returns false when the file is not a site by itself. */
  function acceptSingle(file: File): boolean {
    if (file.name.toLowerCase().endsWith('.zip')) onZip(file)
    else if (isHtmlFile(file.name)) onHtml(file)
    else return false
    return true
  }

  async function handleDrop(e: DragEvent) {
    e.preventDefault()
    setOver(false)
    if (disabled) return
    const files = e.dataTransfer.files
    if (files.length === 1 && files[0] && acceptSingle(files[0])) return
    try {
      const dropped = await collectDroppedFiles(e.dataTransfer.items)
      if (dropped.length === 0) {
        onError(
          'ドロップされたものにファイルが含まれていませんでした。サイトのフォルダ、zip、HTML ファイルのいずれかをドロップしてください。',
        )
        return
      }
      if (dropped.length === 1 && dropped[0] && !dropped[0].path.includes('/')) {
        onError(
          'この形式のファイルだけでは公開できません。HTML ファイル、サイトのフォルダ、zip のいずれかをドロップしてください。',
        )
        return
      }
      onFolder(dropped)
    } catch (err) {
      console.error(err)
      onError(
        'ドロップされた内容を読み取れませんでした。「フォルダを選択」から選び直してください。',
      )
    }
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: drag-and-drop target; keyboard users use the file picker button below
    <div
      className={`dropzone${over ? ' is-over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        if (!disabled) setOver(true)
      }}
      // Moving onto a child also fires dragleave; only leaving the zone counts.
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={handleDrop}
    >
      <p>フォルダ、zip、HTML ファイルをここにドロップ</p>
      <div className="dropzone-actions">
        <button
          type="button"
          className="btn btn-secondary"
          disabled={disabled}
          onClick={() => dirInput.current?.click()}
        >
          フォルダを選択
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={disabled}
          onClick={() => fileInput.current?.click()}
        >
          zip / HTML を選択
        </button>
      </div>
      <input
        ref={dirInput}
        type="file"
        style={{ display: 'none' }}
        // biome-ignore lint/suspicious/noExplicitAny: webkitdirectory is non-standard but universally supported
        {...({ webkitdirectory: '' } as any)}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onFolder(collectInputFiles(e.target.files))
          }
          e.target.value = ''
        }}
      />
      <input
        ref={fileInput}
        type="file"
        accept=".zip,.html,.htm"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) acceptSingle(file)
          e.target.value = ''
        }}
      />
    </div>
  )
}
