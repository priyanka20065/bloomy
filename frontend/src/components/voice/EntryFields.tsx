import { useId, useState } from 'react'
import { MOODS, slugifyTag, tagLabel, type MoodId } from '../../lib/mood'
import { SYMPTOM_OPTIONS } from '../../lib/period'
import { MAX_VOICE_MOODS, MAX_VOICE_TAGS, type SleepQuality } from '../../lib/voice'
import { cn } from '../../lib/cn'
import { Chip, Icon, PillButton, TextInput } from '../ui'

export interface EntryFieldValues {
  moods: MoodId[]
  symptoms: string[]
  sleep: SleepQuality | null
  tags: string[]
}
export const EMPTY_FIELDS: EntryFieldValues = { moods: [], symptoms: [], sleep: null, tags: [] }

const toggleIn = <T,>(list: T[], item: T): T[] => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item])

export function MoodChips({ value, onChange, max = MAX_VOICE_MOODS }: { value: MoodId[]; onChange: (v: MoodId[]) => void; max?: number }) {
  const full = value.length >= max
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {MOODS.map((m) => {
          const on = value.includes(m.id)
          return (
            <Chip key={m.id} selected={on} accent="lavender" disabled={full && !on} className="h-9 disabled:opacity-50" onClick={() => onChange(toggleIn(value, m.id))}>
              <span aria-hidden="true" className="mr-1">
                {m.emoji}
              </span>
              {m.label}
            </Chip>
          )
        })}
      </div>
      {full && <p className="font-body-sm text-body-sm text-secondary">Up to {max} moods</p>}
    </div>
  )
}

export function SymptomChips({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {SYMPTOM_OPTIONS.map((s) => (
        <Chip key={s.id} selected={value.includes(s.id)} accent="peach" className="h-9" onClick={() => onChange(toggleIn(value, s.id))}>
          {s.label}
        </Chip>
      ))}
    </div>
  )
}

const SLEEP_CHOICES: { value: SleepQuality | null; label: string }[] = [
  { value: 'good', label: 'Good' },
  { value: 'okay', label: 'Okay' },
  { value: 'poor', label: 'Poor' },
  { value: null, label: 'Not mentioned' },
]

export function SleepPicker({ value, onChange }: { value: SleepQuality | null; onChange: (v: SleepQuality | null) => void }) {
  const name = useId()
  return (
    <div role="radiogroup" aria-label="Sleep" className="flex flex-wrap gap-2">
      {SLEEP_CHOICES.map((c) => {
        const on = value === c.value
        return (
          <label
            key={c.label}
            className={cn(
              'inline-flex h-9 cursor-pointer items-center rounded-full border px-3.5 font-label-md text-label-md focus-within:shadow-ring',
              on ? 'border-transparent bg-lavender font-bold text-on-surface' : 'border-hairline bg-surface-container-lowest text-on-surface-variant',
            )}
          >
            <input type="radio" name={name} className="sr-only" checked={on} onChange={() => onChange(c.value)} />
            {c.label}
          </label>
        )
      })}
    </div>
  )
}

export function TagEditor({ value, onChange, max = MAX_VOICE_TAGS }: { value: string[]; onChange: (v: string[]) => void; max?: number }) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const add = () => {
    if (!text.trim()) return
    const slug = slugifyTag(text)
    if (!slug) return setError('Use letters and numbers, starting with a letter')
    if (!value.includes(slug)) {
      if (value.length >= max) return setError(`Up to ${max} tags`)
      onChange([...value, slug])
    }
    setError('')
    setText('')
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-end gap-2">
        <TextInput
          label="Add a tag"
          className="flex-1"
          value={text}
          maxLength={40}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              add()
            }
          }}
        />
        <PillButton variant="micro" className="mb-[6px] h-10" onClick={add}>
          Add
        </PillButton>
      </div>
      {error && (
        <p role="status" className="font-body-sm text-body-sm text-error">
          {error}
        </p>
      )}
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {value.map((t) => (
            <li key={t}>
              <span className="inline-flex h-8 items-center gap-1 rounded-full bg-sage pl-3.5 pr-1 font-label-md text-label-md text-on-surface">
                {tagLabel(t)}
                <button type="button" aria-label={`Remove tag ${tagLabel(t)}`} className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-white/50" onClick={() => onChange(value.filter((x) => x !== t))}>
                  <Icon name="close" className="text-[16px]" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <h3 id={id} className="font-label-lg text-label-lg text-on-surface">
        {title}
      </h3>
      <div role="group" aria-labelledby={id}>
        {children}
      </div>
    </div>
  )
}

export function EntryFields({ value, onChange }: { value: EntryFieldValues; onChange: (v: EntryFieldValues) => void }) {
  return (
    <div className="flex flex-col gap-space-md">
      <Group title="Moods">
        <MoodChips value={value.moods} onChange={(moods) => onChange({ ...value, moods })} />
      </Group>
      <Group title="Symptoms">
        <SymptomChips value={value.symptoms} onChange={(symptoms) => onChange({ ...value, symptoms })} />
      </Group>
      <Group title="Sleep">
        <SleepPicker value={value.sleep} onChange={(sleep) => onChange({ ...value, sleep })} />
      </Group>
      <Group title="Tags">
        <TagEditor value={value.tags} onChange={(tags) => onChange({ ...value, tags })} />
      </Group>
    </div>
  )
}
