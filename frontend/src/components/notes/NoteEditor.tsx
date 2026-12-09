import { useEffect, useId, useRef, useState } from 'react'
import { cn } from '../../lib/cn'
import {
  buildNote,
  itemsToText,
  NOTE_COLOR_CLASS,
  NOTE_COLORS,
  NOTE_LIMITS,
  textToItems,
  type ChecklistItem,
  type Note,
  type NoteColor,
  type NoteKind,
} from '../../lib/notes'
import { Chip, Icon, PillButton, TextInput } from '../ui'
import { TagEditor } from '../voice/EntryFields'
import { useFileUrl, type NotesApi } from './shared'

const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf'
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
type Confirm = null | 'delete' | 'discard' | { fileId: string; name: string }

function Attachment({ api, id, onRemove }: { api: NotesApi; id: string; onRemove: (id: string, name: string) => void }) {
  const meta = api.files.get(id)
  const name = meta?.originalName ?? 'attachment'
  const isPdf = meta?.contentType === 'application/pdf'
  const url = useFileUrl(api.fileUrl, id)
  return (
    <li className="flex items-center gap-2 rounded-2xl bg-surface-container-low p-2">
      {isPdf || !meta ? (
        <span className="flex min-w-0 flex-1 items-center gap-2 font-body-md text-body-md text-on-surface">
          <Icon name="picture_as_pdf" className="text-[20px]" />
          <span className="truncate">{name}</span>
          {url && (
            <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${name}`} className="shrink-0 text-primary underline">
              Open
            </a>
          )}
        </span>
      ) : url ? (
        <img src={url} alt={name} className="h-16 w-16 rounded-xl object-cover" />
      ) : (
        <span aria-hidden="true" className="h-16 w-16 rounded-xl bg-white/60" />
      )}
      {!isPdf && meta && <span className="min-w-0 flex-1 truncate font-body-sm text-body-sm text-on-surface-variant">{name}</span>}
      <button
        type="button"
        aria-label={`Remove attachment ${name}`}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-white/60"
        onClick={() => onRemove(id, name)}
      >
        <Icon name="close" className="text-[18px]" />
      </button>
    </li>
  )
}

/**
 * Modal editor for a new note (`note` null) or an existing one. Text edits are saved with Save; attachments of an
 * existing note are uploaded or removed right away. Escape and Cancel ask before dropping unsaved changes.
 */
export function NoteEditor({ note, startKind, api, onClose }: { note: Note | null; startKind: NoteKind; api: NotesApi; onClose: () => void }) {
  const titleId = useId()
  const [kind, setKind] = useState<NoteKind>(note?.kind ?? startKind)
  const [title, setTitle] = useState(note?.title ?? '')
  const [body, setBody] = useState(note?.body ?? '')
  const [items, setItems] = useState<ChecklistItem[]>(note?.items ?? [])
  const [addText, setAddText] = useState('')
  const [color, setColor] = useState<NoteColor>(note?.color ?? 'cream')
  const [tags, setTags] = useState<string[]>(note?.tags ?? [])
  const [pinned, setPinned] = useState(!!note?.pinned)
  const [picked, setPicked] = useState<File[]>([])
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<Confirm>(null)
  const [busy, setBusy] = useState(false)
  const snapshot = (s: object) => JSON.stringify(s)
  const initial = useRef(snapshot({ kind, title, body, items, color, tags, pinned, addText: '', picked: 0 }))
  const dirty = snapshot({ kind, title, body, items, color, tags, pinned, addText, picked: picked.length }) !== initial.current
  const opener = useRef<Element | null>(document.activeElement)
  const dialog = useRef<HTMLDivElement>(null)

  useEffect(() => {
    dialog.current?.focus()
    const o = opener.current
    return () => {
      if (o instanceof HTMLElement && o.isConnected) o.focus()
    }
  }, [])

  const tryClose = () => {
    if (confirm) return setConfirm(null)
    if (dirty) return setConfirm('discard')
    onClose()
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      tryClose()
    } else if (e.key === 'Tab' && dialog.current) {
      const f = Array.from(
        dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),textarea:not([disabled]),a[href]'),
      )
      if (!f.length) return
      const first = f[0]
      const last = f[f.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }

  const switchKind = (next: NoteKind) => {
    if (next === kind) return
    if (next === 'checklist') {
      setItems(textToItems(body))
      setBody('')
    } else {
      setBody(itemsToText(items))
      setItems([])
      setAddText('')
    }
    setKind(next)
  }
  const addItem = () => {
    const text = addText.trim()
    if (!text) return
    setItems((l) => [...l, { text }])
    setAddText('')
  }
  const setItem = (i: number, patch: Partial<ChecklistItem>) => setItems((l) => l.map((it, j) => (j === i ? { ...it, ...patch } : it)))

  const save = async () => {
    const pending = kind === 'checklist' && addText.trim() ? [...items, { text: addText.trim() }] : items
    const input = { kind, title, body: kind === 'text' ? body : '', items: kind === 'checklist' ? pending : [], color, tags, pinned }
    const built = buildNote(input)
    if ('error' in built) return setError(built.error)
    setError('')
    setBusy(true)
    const saved = note ? await api.update(note, input) : await api.create(input, picked)
    setBusy(false)
    if (saved) onClose()
  }
  const doDelete = async () => {
    if (!note) return
    setBusy(true)
    const ok = await api.remove(note)
    setBusy(false)
    if (ok) onClose()
  }
  const doArchive = async () => {
    if (!note) return
    setBusy(true)
    const saved = await api.toggleArchive(note)
    setBusy(false)
    if (saved) onClose()
  }
  const onFiles = (list: FileList | null) => {
    const files = Array.from(list ?? [])
    if (!files.length) return
    if (note) void api.addFiles(note, files)
    else setPicked((p) => [...p, ...files].slice(0, NOTE_LIMITS.attachments))
  }
  const removeAttachment = async (fileId: string) => {
    setConfirm(null)
    if (note) await api.removeFile(note, fileId)
  }

  const heading = note ? 'Edit note' : kind === 'checklist' ? 'New checklist' : 'New note'
  const attachmentIds = note?.attachments ?? []
  return (
    <div className="fixed inset-0 z-[58] flex items-stretch justify-center bg-on-surface/40 sm:items-center sm:p-4" onKeyDown={onKeyDown}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          'flex h-full w-full flex-col overflow-hidden bg-surface-container-lowest shadow-glow-lg focus:outline-none sm:h-auto sm:max-h-full sm:max-w-lg sm:rounded-3xl',
        )}
      >
        <div className="flex items-center justify-between gap-2 px-5 pt-5">
          <h2 id={titleId} className="font-headline-md text-headline-md text-on-surface">
            {heading}
          </h2>
          <button
            type="button"
            role="switch"
            aria-checked={pinned}
            aria-label="Pin this note"
            className={cn('flex h-10 w-10 items-center justify-center rounded-full', pinned ? 'bg-blush' : 'hover:bg-surface-container-low')}
            onClick={() => setPinned((p) => !p)}
          >
            <Icon name="push_pin" filled={pinned} className="text-[22px]" />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          <TextInput label="Title" value={title} maxLength={NOTE_LIMITS.title} onChange={(e) => setTitle(e.target.value)} />
          <div className="flex gap-2" role="group" aria-label="Note type">
            <Chip selected={kind === 'text'} onClick={() => switchKind('text')}>
              Text
            </Chip>
            <Chip selected={kind === 'checklist'} onClick={() => switchKind('checklist')}>
              Checklist
            </Chip>
          </div>
          {kind === 'text' ? (
            <div>
              <label htmlFor={`${titleId}-body`} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
                Note
              </label>
              <textarea
                id={`${titleId}-body`}
                rows={6}
                maxLength={NOTE_LIMITS.body}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="w-full rounded-2xl border border-hairline bg-surface-container-lowest p-4 font-body-lg text-body-lg text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none"
              />
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <ul className="flex flex-col gap-2">
                {items.map((it, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={`Item ${i + 1} done`}
                      className="h-5 w-5 shrink-0 accent-primary"
                      checked={!!it.done}
                      onChange={(e) => setItem(i, { done: e.target.checked })}
                    />
                    <input
                      aria-label={`Item ${i + 1}`}
                      value={it.text}
                      maxLength={NOTE_LIMITS.itemText}
                      onChange={(e) => setItem(i, { text: e.target.value })}
                      className="h-11 min-w-0 flex-1 rounded-2xl border border-hairline bg-surface-container-lowest px-3 font-body-md text-body-md text-on-surface focus:border-primary-container focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label={`Remove item ${i + 1}`}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-surface-container-low"
                      onClick={() => setItems((l) => l.filter((_, j) => j !== i))}
                    >
                      <Icon name="close" className="text-[18px]" />
                    </button>
                  </li>
                ))}
              </ul>
              <TextInput
                label="Add an item"
                value={addText}
                maxLength={NOTE_LIMITS.itemText}
                onChange={(e) => setAddText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addItem()
                  }
                }}
              />
            </div>
          )}
          <div role="radiogroup" aria-label="Colour" className="flex flex-wrap gap-3">
            {NOTE_COLORS.map((c) => (
              <label key={c} className="cursor-pointer">
                <input type="radio" name={`${titleId}-colour`} aria-label={cap(c)} className="peer sr-only" checked={color === c} onChange={() => setColor(c)} />
                <span
                  aria-hidden="true"
                  className={cn(
                    'block h-9 w-9 rounded-full border border-hairline peer-checked:ring-2 peer-checked:ring-primary peer-focus-visible:ring-2 peer-focus-visible:ring-primary',
                    NOTE_COLOR_CLASS[c],
                  )}
                />
              </label>
            ))}
          </div>
          <TagEditor value={tags} onChange={setTags} max={NOTE_LIMITS.tags} />
          <div className="flex flex-col gap-2">
            <label htmlFor={`${titleId}-files`} className="font-label-lg text-label-lg text-on-surface">
              Attach photos or PDFs
            </label>
            <input
              id={`${titleId}-files`}
              type="file"
              multiple
              accept={ACCEPT}
              className="font-body-sm text-body-sm"
              onChange={(e) => {
                onFiles(e.target.files)
                e.target.value = ''
              }}
            />
            {api.uploading && (
              <p role="status" className="font-body-sm text-body-sm text-secondary">
                Uploading…
              </p>
            )}
            {(attachmentIds.length > 0 || picked.length > 0) && (
              <ul className="flex flex-col gap-2">
                {attachmentIds.map((id) => (
                  <Attachment key={id} api={api} id={id} onRemove={(fileId, name) => setConfirm({ fileId, name })} />
                ))}
                {picked.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-2xl bg-surface-container-low p-2">
                    <Icon name={f.type === 'application/pdf' ? 'picture_as_pdf' : 'image'} className="text-[20px]" />
                    <span className="min-w-0 flex-1 truncate font-body-md text-body-md">{f.name}</span>
                    <button
                      type="button"
                      aria-label={`Remove attachment ${f.name}`}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-white/60"
                      onClick={() => setPicked((p) => p.filter((_, j) => j !== i))}
                    >
                      <Icon name="close" className="text-[18px]" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {error && (
            <p role="alert" className="font-body-sm text-body-sm text-error">
              {error}
            </p>
          )}
        </div>
        <div className="border-t border-hairline px-5 py-4">
          {confirm ? (
            <div role="group" aria-label="Please confirm" className="flex flex-col gap-3">
              <p className="font-body-md text-body-md text-on-surface">
                {confirm === 'delete'
                  ? 'Delete this note? Its attachments are deleted too.'
                  : confirm === 'discard'
                    ? 'Discard your changes?'
                    : `Remove ${confirm.name}?`}
              </p>
              <div className="flex flex-wrap gap-2">
                {confirm === 'discard' ? (
                  <>
                    <PillButton variant="dark" onClick={onClose}>
                      Discard
                    </PillButton>
                    <PillButton variant="secondary" onClick={() => setConfirm(null)}>
                      Keep editing
                    </PillButton>
                  </>
                ) : (
                  <>
                    <PillButton variant="dark" disabled={busy} onClick={() => (confirm === 'delete' ? void doDelete() : void removeAttachment(confirm.fileId))}>
                      {confirm === 'delete' ? 'Yes, delete' : 'Yes, remove'}
                    </PillButton>
                    <PillButton variant="secondary" onClick={() => setConfirm(null)}>
                      Keep it
                    </PillButton>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {note && (
                <>
                  <PillButton variant="ghost" disabled={busy} onClick={() => void doArchive()}>
                    {note.archived ? 'Unarchive' : 'Archive'}
                  </PillButton>
                  <PillButton variant="ghost" disabled={busy} onClick={() => setConfirm('delete')}>
                    Delete
                  </PillButton>
                </>
              )}
              <span className="flex-1" />
              <PillButton variant="secondary" onClick={tryClose}>
                Cancel
              </PillButton>
              <PillButton disabled={busy} onClick={() => void save()}>
                Save
              </PillButton>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
