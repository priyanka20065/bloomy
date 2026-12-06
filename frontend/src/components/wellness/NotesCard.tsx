import { useState, type FormEvent } from 'react'
import { parseISO } from '../../lib/dates'
import type { NoteData } from '../../lib/hooks/useWellnessHub'
import type { RecordView } from '../../lib/records'
import type { Hub } from '../../lib/wellness'
import { Card } from '../ui/Card'
import { PillButton } from '../ui/PillButton'
import { EmptyState } from '../ui/States'
import { SectionHeader } from '../ui/SectionHeader'
import { TextInput } from '../ui/TextInput'
import { ConfirmDelete, TextAreaField } from './Fields'

export const fmtDate = (iso: string) => parseISO(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

interface Api {
  create: (date: string, data: NoteData) => Promise<RecordView<NoteData> | null>
  update: (id: string, date: string, data: NoteData) => Promise<RecordView<NoteData> | null>
  remove: (id: string) => Promise<boolean>
}

/** Personal health notes: add, edit, delete. */
export function NotesCard({ hub, notes, today, api }: { hub: Hub; notes: RecordView<NoteData>[]; today: string; api: Api }) {
  const [editing, setEditing] = useState<RecordView<NoteData> | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [errors, setErrors] = useState<{ title?: string; body?: string }>({})
  const [busy, setBusy] = useState(false)

  const reset = () => {
    setEditing(null)
    setTitle('')
    setBody('')
    setErrors({})
  }
  const startEdit = (n: RecordView<NoteData>) => {
    setEditing(n)
    setTitle(n.data.title)
    setBody(n.data.body)
    setErrors({})
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    const errs: typeof errors = {}
    if (!title.trim()) errs.title = 'Add a title'
    else if (title.trim().length > 120) errs.title = 'Title can be at most 120 characters'
    if (!body.trim()) errs.body = 'Write a few words'
    else if (body.length > 5000) errs.body = 'Note can be at most 5000 characters'
    setErrors(errs)
    if (Object.keys(errs).length) return
    setBusy(true)
    const data: NoteData = { hub, title: title.trim(), body: body.trim() }
    const saved = editing ? await api.update(editing.id, editing.date ?? today, data) : await api.create(today, data)
    setBusy(false)
    if (saved) reset()
  }

  const sorted = [...notes].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || b.createdAt.localeCompare(a.createdAt))
  return (
    <Card className="!rounded-xl !p-space-lg" aria-label="Health notes">
      <SectionHeader icon="sticky_note_2" accent="peach" title="My health notes" />
      <form onSubmit={submit} noValidate aria-label={editing ? 'Edit note' : 'Add note'} className="mb-space-md flex flex-col gap-space-sm">
        <TextInput label="Note title" value={title} maxLength={140} error={errors.title} onChange={(e) => setTitle(e.target.value)} />
        <TextAreaField label="Note" value={body} error={errors.body} onChange={(e) => setBody(e.target.value)} />
        <div className="flex gap-2">
          <PillButton type="submit" variant="primary" icon={editing ? 'check' : 'add'} disabled={busy}>
            {editing ? 'Save note' : 'Add note'}
          </PillButton>
          {editing && (
            <PillButton variant="ghost" onClick={reset}>
              Cancel
            </PillButton>
          )}
        </div>
      </form>
      {sorted.length === 0 ? (
        <EmptyState bunny={false} title="No notes yet" description="Jot down questions for your doctor or things you want to remember." />
      ) : (
        <ul className="flex flex-col gap-2">
          {sorted.map((n) => (
            <li key={n.id} className="rounded-2xl bg-surface-container-low p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="break-words font-title-md text-title-md text-on-surface">{n.data.title}</h3>
                  {n.date && <span className="font-label-sm text-label-sm text-secondary">{fmtDate(n.date)}</span>}
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                  <PillButton variant="compactWhite" icon="edit" aria-label={`Edit note ${n.data.title}`} onClick={() => startEdit(n)}>
                    Edit
                  </PillButton>
                  <ConfirmDelete what={`note ${n.data.title}`} onConfirm={() => void api.remove(n.id)} />
                </div>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words font-body-md text-body-md text-on-surface-variant">{n.data.body}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
