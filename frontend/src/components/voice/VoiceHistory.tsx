import { useId, useMemo, useState } from 'react'
import { cn } from '../../lib/cn'
import { addDays, parseISO, toISO } from '../../lib/dates'
import { moodDef, MOODS, tagLabel, type MoodId } from '../../lib/mood'
import { symptomLabel } from '../../lib/period'
import { fmtDuration, searchVoiceEntries, type SleepQuality, type VoiceEntry, type VoiceEntryInput } from '../../lib/voice'
import { Card, EmptyState, PillButton, SectionHeader, Skeleton } from '../ui'
import { EntryFields, type EntryFieldValues } from './EntryFields'

const PAGE = 20
const CLAMP_AT = 280
const SLEEP_LABEL: Record<string, string> = { good: 'Good', okay: 'Okay', poor: 'Poor' }
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Today", "Yesterday", otherwise "Mon, 2 Jun". */
function dateHeading(date: string, today: string): string {
  if (date === today) return 'Today'
  if (date === toISO(addDays(parseISO(today), -1))) return 'Yesterday'
  const d = parseISO(date)
  return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`
}

interface Props {
  entries: VoiceEntry[]
  loading: boolean
  today: string
  onUpdate: (entry: VoiceEntry, input: VoiceEntryInput) => Promise<VoiceEntry | null>
  onRemove: (entry: VoiceEntry) => Promise<boolean>
  audioUrl: (fileId: string) => Promise<string | null>
}

function Playback({ fileId, time, audioUrl }: { fileId: string; time: string; audioUrl: Props['audioUrl'] }) {
  const [state, setState] = useState<'idle' | 'loading' | 'missing'>('idle')
  const [url, setUrl] = useState<string | null>(null)
  if (url) return <audio controls src={url} className="h-10 w-full max-w-sm" />
  return (
    <div className="flex flex-col gap-1">
      <div>
        <PillButton
          variant="micro"
          icon="play_arrow"
          aria-label={`Play recording from ${time}`}
          disabled={state === 'loading'}
          onClick={async () => {
            setState('loading')
            let u: string | null = null
            try {
              u = await audioUrl(fileId)
            } catch {
              u = null
            }
            if (u) setUrl(u)
            else setState('missing')
          }}
        >
          {state === 'loading' ? 'Loading…' : 'Play recording'}
        </PillButton>
      </div>
      {state === 'missing' && (
        <p role="alert" className="font-body-sm text-body-sm text-error">
          That recording is no longer available.
        </p>
      )}
    </div>
  )
}

function EditForm({ entry, onSave, onCancel }: { entry: VoiceEntry; onSave: (input: VoiceEntryInput) => Promise<boolean>; onCancel: () => void }) {
  const id = useId()
  const [text, setText] = useState(entry.transcript)
  const [fields, setFields] = useState<EntryFieldValues>({
    moods: (entry.moods ?? []) as MoodId[],
    symptoms: entry.symptoms ?? [],
    sleep: (entry.sleep as SleepQuality | undefined) ?? null,
    tags: entry.tags ?? [],
  })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const submit = async () => {
    const transcript = text.trim()
    if (!transcript) return setError('Add a few words before saving.')
    setError('')
    setSaving(true)
    try {
      await onSave({ transcript, moods: fields.moods, symptoms: fields.symptoms, sleep: fields.sleep ?? undefined, tags: fields.tags })
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="flex flex-col gap-space-md">
      <div>
        <label htmlFor={`${id}-t`} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
          What you said
        </label>
        <textarea
          id={`${id}-t`}
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="w-full rounded-2xl border border-hairline bg-surface-container-lowest p-3 font-body-md text-body-md text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none"
        />
        {error && (
          <p role="alert" className="mt-1 font-body-sm text-body-sm text-error">
            {error}
          </p>
        )}
      </div>
      <EntryFields value={fields} onChange={setFields} />
      <div className="flex flex-wrap gap-2">
        <PillButton variant="dark" disabled={saving} onClick={() => void submit()}>
          Save changes
        </PillButton>
        <PillButton variant="ghost" onClick={onCancel}>
          Cancel
        </PillButton>
      </div>
    </div>
  )
}

function EntryItem({ entry, heading, props }: { entry: VoiceEntry; heading: string; props: Props }) {
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const time = entry.time ?? 'unknown time'
  const long = entry.transcript.length > CLAMP_AT
  const moods = entry.moods ?? []
  const symptoms = entry.symptoms ?? []
  const tags = entry.tags ?? []

  if (editing) {
    return (
      <li className="rounded-2xl bg-surface-container-low p-3">
        <EditForm
          entry={entry}
          onCancel={() => setEditing(false)}
          onSave={async (input) => {
            const saved = await props.onUpdate(entry, input)
            if (saved) setEditing(false)
            return !!saved
          }}
        />
      </li>
    )
  }
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-2xl bg-surface-container-low p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-label-md text-label-md text-secondary">
        {entry.time && <span>{entry.time}</span>}
        {entry.durationSec != null && <span>{fmtDuration(entry.durationSec)}</span>}
        {entry.edited && <span className="rounded-full bg-lavender px-2.5 py-0.5 font-label-sm text-label-sm text-on-surface">Edited</span>}
      </div>
      <div>
        <p className={cn('whitespace-pre-wrap break-words font-body-md text-body-md text-on-surface', long && !expanded && 'line-clamp-4')}>{entry.transcript}</p>
        {long && (
          <button type="button" className="mt-1 font-label-md text-label-md text-primary underline" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
            {expanded ? 'Show less' : 'Show more'}
          </button>
        )}
      </div>
      {(moods.length > 0 || symptoms.length > 0) && (
        <ul className="flex flex-wrap gap-1.5">
          {moods.map((id) => {
            const def = moodDef(id)
            return (
              <li key={`m-${id}`} className={cn('rounded-full px-2.5 py-0.5 font-label-sm text-label-sm text-on-surface', def?.color ?? 'bg-lavender')}>
                <span aria-hidden="true" className="mr-1">
                  {def?.emoji}
                </span>
                {def?.label ?? id}
              </li>
            )
          })}
          {symptoms.map((id) => (
            <li key={`s-${id}`} className="rounded-full bg-peach px-2.5 py-0.5 font-label-sm text-label-sm text-on-surface">
              {symptomLabel(id)}
            </li>
          ))}
        </ul>
      )}
      {entry.sleep && <p className="font-body-sm text-body-sm text-on-surface-variant">Sleep: {SLEEP_LABEL[entry.sleep] ?? entry.sleep}</p>}
      {tags.length > 0 && (
        <ul aria-label="Tags" className="flex flex-wrap gap-x-2 gap-y-1 font-label-md text-label-md text-secondary">
          {tags.map((t) => (
            <li key={t}>#{tagLabel(t)}</li>
          ))}
        </ul>
      )}
      {entry.audioFileId && <Playback fileId={entry.audioFileId} time={time} audioUrl={props.audioUrl} />}
      {confirming ? (
        <div role="group" aria-label="Confirm delete" className="flex flex-wrap items-center gap-2">
          <span className="font-label-md text-label-md text-on-surface">Delete this entry?{entry.audioFileId ? ' Its recording is deleted too.' : ''}</span>
          <PillButton
            variant="dark"
            className="!h-9 !py-0"
            onClick={async () => {
              if (!(await props.onRemove(entry))) setConfirming(false)
            }}
          >
            Yes, delete
          </PillButton>
          <PillButton variant="ghost" className="!py-1" onClick={() => setConfirming(false)}>
            Keep it
          </PillButton>
        </div>
      ) : (
        <div className="flex gap-2">
          <PillButton variant="micro" icon="edit" aria-label={`Edit entry from ${heading} ${time}`} onClick={() => setEditing(true)}>
            Edit
          </PillButton>
          <PillButton variant="micro" icon="delete" aria-label={`Delete entry from ${heading} ${time}`} onClick={() => setConfirming(true)}>
            Delete
          </PillButton>
        </div>
      )}
    </li>
  )
}

export function VoiceHistory(props: Props) {
  const { entries, loading, today } = props
  const [query, setQuery] = useState('')
  const [mood, setMood] = useState('')
  const [shown, setShown] = useState(PAGE)
  const searchId = useId()
  const moodId = useId()
  const matches = useMemo(() => searchVoiceEntries(entries, query, mood || null), [entries, query, mood])
  const visible = matches.slice(0, shown)
  const groups = useMemo(() => {
    const out: { date: string; items: VoiceEntry[] }[] = []
    for (const e of visible) {
      const last = out[out.length - 1]
      if (last && last.date === e.date) last.items.push(e)
      else out.push({ date: e.date, items: [e] })
    }
    return out
  }, [visible])

  return (
    <Card>
      <SectionHeader icon="history" title="Your entries" accent="lavender" />
      {loading ? (
        <div role="status" aria-label="Loading your entries" className="flex flex-col gap-3">
          <Skeleton className="block h-16 w-full" />
          <Skeleton className="block h-16 w-full" />
          <Skeleton className="block h-16 w-3/4" />
        </div>
      ) : entries.length === 0 ? (
        <EmptyState title="No voice entries yet" description="Record your first entry when you are ready." />
      ) : (
        <div className="flex flex-col gap-space-md">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            <div>
              <label htmlFor={searchId} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
                Search entries
              </label>
              <input
                id={searchId}
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setShown(PAGE)
                }}
                className="h-[52px] w-full rounded-2xl border border-hairline bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor={moodId} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
                Filter by mood
              </label>
              <select
                id={moodId}
                value={mood}
                onChange={(e) => {
                  setMood(e.target.value)
                  setShown(PAGE)
                }}
                className="h-[52px] w-full rounded-2xl border border-hairline bg-surface-container-lowest px-3 font-body-lg text-body-lg text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none sm:w-48"
              >
                <option value="">All moods</option>
                {MOODS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {matches.length === 0 ? (
            <p role="status" className="py-space-md text-center font-body-md text-body-md text-on-surface-variant">
              No entries match your search.
            </p>
          ) : (
            <>
              {groups.map((g) => {
                const heading = dateHeading(g.date, today)
                return (
                  <section key={g.date} aria-label={heading} className="flex flex-col gap-2">
                    <h3 className="font-label-lg text-label-lg text-on-surface">{heading}</h3>
                    <ul className="flex flex-col gap-3">
                      {g.items.map((e) => (
                        <EntryItem key={e.id} entry={e} heading={heading} props={props} />
                      ))}
                    </ul>
                  </section>
                )
              })}
              {matches.length > shown && (
                <div className="flex justify-center">
                  <PillButton variant="secondary" onClick={() => setShown((n) => n + PAGE)}>
                    Show more entries
                  </PillButton>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </Card>
  )
}
