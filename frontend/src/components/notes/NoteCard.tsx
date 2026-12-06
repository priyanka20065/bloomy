import { cn } from '../../lib/cn'
import { friendlyDate, todayISO } from '../../lib/dates'
import { tagLabel } from '../../lib/mood'
import { checklistProgress, NOTE_COLOR_CLASS, type Note } from '../../lib/notes'
import { Icon } from '../ui'
import { useFileUrl, type NotesApi } from './shared'

const PREVIEW_ITEMS = 5

function Thumb({ api, id, name }: { api: NotesApi; id: string; name: string }) {
  const url = useFileUrl(api.fileUrl, id)
  if (!url) return <div aria-hidden="true" className="h-28 w-full rounded-2xl bg-white/50" />
  return <img src={url} alt={name} className="h-28 w-full rounded-2xl object-cover" />
}

export function NoteCard({ note, api, onOpen }: { note: Note; api: NotesApi; onOpen: (note: Note) => void }) {
  const label = note.title || 'note'
  const items = note.items ?? []
  const shown = items.slice(0, PREVIEW_ITEMS)
  const { done, total } = checklistProgress(items)
  const attachments = note.attachments ?? []
  const imageId = attachments.find((id) => api.files.get(id)?.contentType.startsWith('image/'))
  const stamp = (note.updatedAt || note.createdAt || note.date || '').slice(0, 10)
  return (
    <article
      aria-label={label}
      className={cn('mb-space-md flex break-inside-avoid flex-col gap-2 rounded-3xl p-4 shadow-glow', NOTE_COLOR_CLASS[note.color ?? 'cream'])}
    >
      <div className="flex items-start gap-2">
        {/* The text area is clickable for mouse and touch; the Open button below serves the keyboard. */}
        <div className="min-w-0 flex-1 cursor-pointer" onClick={() => onOpen(note)}>
          {note.title && <h3 className="break-words font-headline-md text-headline-md text-on-surface">{note.title}</h3>}
        </div>
        <button
          type="button"
          aria-label={`${note.pinned ? 'Unpin' : 'Pin'} ${label}`}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-white/60"
          onClick={() => void api.togglePin(note)}
        >
          <Icon name="push_pin" filled={!!note.pinned} className="text-[20px]" />
        </button>
      </div>
      {imageId && (
        <div className="cursor-pointer" onClick={() => onOpen(note)}>
          <Thumb api={api} id={imageId} name={api.files.get(imageId)?.originalName ?? 'Attached photo'} />
        </div>
      )}
      {note.kind === 'text' && note.body && (
        <div className="cursor-pointer" onClick={() => onOpen(note)}>
          <p className="line-clamp-6 whitespace-pre-line break-words font-body-md text-body-md text-on-surface-variant">{note.body}</p>
        </div>
      )}
      {note.kind === 'checklist' && total > 0 && (
        <div className="flex flex-col gap-1">
          <ul className="flex flex-col">
            {shown.map((it, i) => (
              <li key={i}>
                <label className="flex min-h-9 cursor-pointer items-center gap-2 font-body-md text-body-md text-on-surface-variant">
                  <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" checked={!!it.done} onChange={() => void api.toggleItem(note, i)} />
                  <span className={cn('min-w-0 break-words', it.done && 'line-through opacity-70')}>{it.text}</span>
                </label>
              </li>
            ))}
          </ul>
          {items.length > shown.length && <p className="font-label-md text-label-md text-secondary">+{items.length - shown.length} more</p>}
          <p className="font-label-md text-label-md text-secondary">
            {done}/{total} done
          </p>
        </div>
      )}
      {(note.tags?.length ?? 0) > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
          {note.tags!.map((t) => (
            <li key={t} className="rounded-full bg-white/60 px-2.5 py-0.5 font-label-md text-label-md text-on-surface-variant">
              {tagLabel(t)}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-1 flex items-center gap-2 font-label-md text-label-md text-secondary">
        {attachments.length > 0 && (
          <span className="inline-flex items-center gap-0.5" aria-label={`${attachments.length} attachment${attachments.length === 1 ? '' : 's'}`}>
            <Icon name="attach_file" className="text-[16px]" />
            {attachments.length}
          </span>
        )}
        {stamp && <span>{friendlyDate(stamp, todayISO())}</span>}
        <button type="button" aria-label={`Open ${label}`} className="ml-auto rounded-full px-3 py-1.5 hover:bg-white/60" onClick={() => onOpen(note)}>
          Open
        </button>
      </div>
    </article>
  )
}
