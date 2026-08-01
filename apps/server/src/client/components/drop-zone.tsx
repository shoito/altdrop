import { type DragEvent, useRef, useState } from 'react'
import { collectDroppedFiles, collectInputFiles, type DroppedFile } from '../lib/zip'

interface DropZoneProps {
  disabled: boolean
  onFolder: (files: DroppedFile[]) => void
  onZip: (file: File) => void
  onError: (message: string) => void
}

// DnD + fallback inputs (<input webkitdirectory> and a .zip picker).
// A single dropped .zip goes down the zip path; anything else is treated as
// folder content and zipped in the browser.

export function DropZone({ disabled, onFolder, onZip, onError }: DropZoneProps) {
  const [over, setOver] = useState(false)
  const dirInput = useRef<HTMLInputElement>(null)
  const zipInput = useRef<HTMLInputElement>(null)

  async function handleDrop(e: DragEvent) {
    e.preventDefault()
    setOver(false)
    if (disabled) return
    const files = e.dataTransfer.files
    if (files.length === 1 && files[0] && files[0].name.toLowerCase().endsWith('.zip')) {
      onZip(files[0])
      return
    }
    try {
      const dropped = await collectDroppedFiles(e.dataTransfer.items)
      if (dropped.length === 0) {
        onError(
          'ドロップされたものにファイルが含まれていませんでした。サイトのフォルダごと、または zip をドロップしてください。',
        )
        return
      }
      if (dropped.length === 1 && dropped[0] && !dropped[0].path.includes('/')) {
        onError(
          'ファイル 1 つだけでは公開できません。サイトのフォルダごと、または zip をドロップしてください。',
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
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={handleDrop}
    >
      <p>フォルダまたは zip をここにドロップ</p>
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
          onClick={() => zipInput.current?.click()}
        >
          zip を選択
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
        ref={zipInput}
        type="file"
        accept=".zip"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) onZip(file)
          e.target.value = ''
        }}
      />
    </div>
  )
}
