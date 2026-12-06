import { useId, useState } from 'react'
import { cn } from '../../lib/cn'
import { parseISO } from '../../lib/dates'
import type { useJournal } from '../../lib/hooks/useJournal'
import { journalPreview, MAX_GRATITUDE_ITEM, MAX_GRATITUDE_ITEMS, MAX_JOURNAL_TEXT, MAX_TITLE, type JournalEntry } from '../../lib/journal'
import { Card, SectionHeader, PillButton, TextInput, useToast } from '../ui'

type Journal = ReturnType<typeof useJournal>
export const longDate = (iso: string) => parseISO(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
const FIELD =
  'w-full resize-y rounded-2xl border border-hairline bg-surface-container-lowest px-4 py-3 font-body-md text-body-md text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none'

function Counter({ id, n, max }: { id: string; n: number; max: number }) {
  return (
    <p id={id} className={cn('mt-1 text-right font-label-sm text-label-sm', n > max - max / 20 ? 'text-error' : 'text-secondary')}>
      {n.toLocaleString()} / {max.toLocaleString()}
    </p>
  )
}

function JournalForm({ journal, date, entry }: { journal: Journal; date: string; entry?: JournalEntry }) {
  const uid = useId()
  const toast = useToast()
  const [title, setTitle] = useState(entry?.title ?? '')
  const [text, setText] = useState(entry?.text ?? '')
  const [busy, setBusy] = useState(false)
  return (
    <Card as="section" aria-label="Journal">
      <SectionHeader icon="edit_note" title="Journal" accent="lavender" />
      <div className="flex flex-col gap-space-sm">
        <TextInput label="Title (optional)" value={title} maxLength={MAX_TITLE} onChange={(e) => setTitle(e.target.value)} />
        <div>
          <label htmlFor={`${uid}-t`} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
            What is on your mind?
          </label>
          <textarea id={`${uid}-t`} rows={6} value={text} maxLength={MAX_JOURNAL_TEXT} onChange={(e) => setText(e.target.value)} aria-describedby={`${uid}-c`} className={FIELD} />
          <Counter id={`${uid}-c`} n={text.length} max={MAX_JOURNAL_TEXT} />
        </div>
        <PillButton
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            if (await journal.save('journal', date, { title, text })) toast.show('Journal saved')
            setBusy(false)
          }}
        >
          Save journal
        </PillButton>
      </div>
    </Card>
  )
}

function GratitudeForm({ journal, date, entry }: { journal: Journal; date: string; entry?: JournalEntry }) {
  const uid = useId()
  const toast = useToast()
  const [items, setItems] = useState<string[]>(() => {
    const own = entry?.items ?? []
    return [...own, ...Array(Math.max(0, 3 - own.length)).fill('')].slice(0, MAX_GRATITUDE_ITEMS)
  })
  const [busy, setBusy] = useState(false)
  return (
    <Card as="section" aria-label="Gratitude">
      <SectionHeader icon="favorite" title="Gratitude" accent="peach" />
      <div className="flex flex-col gap-space-sm">
        {items.map((v, i) => (
          <TextInput
            key={i}
            label={`I am grateful for (${i + 1})`}
            value={v}
            maxLength={MAX_GRATITUDE_ITEM}
            onChange={(e) => setItems((l) => l.map((x, j) => (j === i ? e.target.value : x)))}
          />
        ))}
        <div className="flex flex-wrap gap-2">
          {items.length < MAX_GRATITUDE_ITEMS && (
            <PillButton variant="ghost" icon="add" onClick={() => setItems((l) => [...l, ''])}>
              Add another
            </PillButton>
          )}
          <PillButton
            id={`${uid}-save`}
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              if (await journal.save('gratitude', date, { items, title: entry?.title, text: entry?.text })) toast.show('Gratitude saved')
              setBusy(false)
            }}
          >
            Save gratitude
          </PillButton>
        </div>
      </div>
    </Card>
  )
}

interface Props {
  journal: Journal
  date: string
  today: string
  onDate: (iso: string) => void
}

/** Date picker, journal and gratitude forms, and search over both. */
export function JournalPanel({ journal, date, today, onDate }: Props) {
  const [query, setQuery] = useState('')
  const results = query.trim() ? journal.search(query).slice(0, 20) : []
  // The forms start from the saved entry; remount when the date changes or the first load finishes.
  const key = `${date}:${journal.loading ? 'loading' : 'ready'}`
  return (
    <div className="flex min-w-0 flex-col gap-space-md">
      <Card variant="soft">
        <SectionHeader icon="menu_book" title="Journal & gratitude" accent="lavender" />
        <div className="flex flex-col gap-space-sm">
          <TextInput
            label="Date"
            type="date"
            value={date}
            max={today}
            onChange={(e) => {
              if (e.target.value && e.target.value <= today) onDate(e.target.value)
            }}
          />
          <p className="font-label-md text-label-md text-secondary">{longDate(date)}</p>
          <TextInput label="Search your entries" type="search" value={query} placeholder="Search journal and gratitude" onChange={(e) => setQuery(e.target.value)} />
          {query.trim() &&
            (results.length ? (
              <ul aria-label="Search results" className="flex flex-col gap-2">
                {results.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => onDate(r.date)}
                      className="w-full rounded-2xl bg-surface-container-low p-3 text-left hover:bg-primary-fixed/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <span className="block font-label-md text-label-md font-bold text-on-surface">
                        {parseISO(r.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} · {r.kind === 'gratitude' ? 'Gratitude' : 'Journal'}
                      </span>
                      <span className="block break-words font-body-sm text-body-sm text-on-surface-variant">{journalPreview(r)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="font-body-md text-body-md text-on-surface-variant">Nothing found for that search.</p>
            ))}
        </div>
      </Card>
      <JournalForm key={`j-${key}`} journal={journal} date={date} entry={journal.entryFor('journal', date)} />
      <GratitudeForm key={`g-${key}`} journal={journal} date={date} entry={journal.entryFor('gratitude', date)} />
    </div>
  )
}
