import { useMemo, useState } from 'react'
import { NoteCard } from '../components/notes/NoteCard'
import { NoteEditor } from '../components/notes/NoteEditor'
import { Chip, EmptyState, ErrorState, PillButton, Skeleton } from '../components/ui'
import { useNotes } from '../lib/hooks/useNotes'
import { tagLabel } from '../lib/mood'
import { searchNotes, tagCounts, type Note, type NoteKind } from '../lib/notes'

type Editing = { id: string | null; kind: NoteKind; key: number }

export function Notes() {
  const api = useNotes()
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState<'notes' | 'archive'>('notes')
  const [tagPick, setTagPick] = useState<string | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [seq, setSeq] = useState(0)

  const tags = useMemo(() => tagCounts(api.notes), [api.notes])
  const tag = tab === 'notes' && tagPick && tags.some((t) => t.tag === tagPick) ? tagPick : null
  const shown = useMemo(() => searchNotes(api.notes, query, { tag, archived: tab === 'archive' }), [api.notes, query, tag, tab])
  const pinned = shown.filter((n) => n.pinned)
  const others = shown.filter((n) => !n.pinned)
  const open = (kind: NoteKind, id: string | null = null) => {
    setSeq((s) => s + 1)
    setEditing({ id, kind, key: seq })
  }
  const editNote = editing?.id ? (api.notes.find((n) => n.id === editing.id) ?? null) : null
  const filtering = query.trim() !== '' || tag !== null

  const grid = (list: Note[]) => (
    <div className="columns-1 gap-space-md sm:columns-2 xl:columns-3">
      {list.map((n) => (
        <NoteCard key={n.id} note={n} api={api} onOpen={(note) => open(note.kind, note.id)} />
      ))}
    </div>
  )

  let content
  if (api.loading && api.notes.length === 0) {
    content = (
      <div role="status" aria-label="Loading your notes" className="grid grid-cols-1 gap-space-md sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col gap-3 rounded-3xl bg-surface-container-low p-4">
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        ))}
      </div>
    )
  } else if (api.error) {
    content = <ErrorState message="We could not load your notes." onRetry={() => void api.reload()} />
  } else if (shown.length === 0) {
    content = filtering ? (
      <EmptyState title="No notes match your search." />
    ) : tab === 'archive' ? (
      <EmptyState title="Nothing archived" description="Notes you archive are kept here." />
    ) : (
      <EmptyState
        title="No notes yet"
        description="Write down a thought, a list or something to remember."
        action={<PillButton onClick={() => open('text')}>Write your first note</PillButton>}
      />
    )
  } else if (pinned.length > 0) {
    content = (
      <div className="flex flex-col gap-space-lg">
        <section aria-labelledby="notes-pinned">
          <h3 id="notes-pinned" className="mb-2 font-label-lg text-label-lg uppercase tracking-wide text-secondary">
            Pinned
          </h3>
          {grid(pinned)}
        </section>
        {others.length > 0 && (
          <section aria-labelledby="notes-others">
            <h3 id="notes-others" className="mb-2 font-label-lg text-label-lg uppercase tracking-wide text-secondary">
              Others
            </h3>
            {grid(others)}
          </section>
        )}
      </div>
    )
  } else {
    content = grid(others)
  }

  return (
    <>
      <div className="min-w-0">
        <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Notes</h2>
        <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">Thoughts, lists and little things to remember.</p>
      </div>
      <div className="flex min-w-0 flex-col gap-space-md">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[200px] flex-1">
            <label htmlFor="notes-search" className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
              Search notes
            </label>
            <input
              id="notes-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-[52px] w-full rounded-2xl border border-hairline bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <PillButton icon="add" onClick={() => open('text')}>
              New note
            </PillButton>
            <PillButton variant="ghost" icon="checklist" onClick={() => open('checklist')}>
              New checklist
            </PillButton>
          </div>
        </div>
        <div role="tablist" aria-label="Notes view" className="flex gap-2">
          {(['notes', 'archive'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              className={`h-10 rounded-full px-5 font-label-lg text-label-lg ${tab === t ? 'bg-primary-container text-on-primary-container shadow-glow-sm' : 'bg-surface-container-low text-on-surface-variant'}`}
              onClick={() => setTab(t)}
            >
              {t === 'notes' ? 'Notes' : 'Archive'}
            </button>
          ))}
        </div>
        {tab === 'notes' && tags.length > 0 && (
          <div role="group" aria-label="Filter by tag" className="flex flex-wrap gap-2">
            {tags.map(({ tag: t }) => (
              <Chip key={t} selected={tag === t} accent="lavender" onClick={() => setTagPick(tag === t ? null : t)}>
                {tagLabel(t)}
              </Chip>
            ))}
          </div>
        )}
        <div role="tabpanel">{content}</div>
      </div>
      {editing && (
        <NoteEditor
          key={editing.key}
          note={editNote}
          startKind={editing.kind}
          api={api}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  )
}
