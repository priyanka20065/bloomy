import { useId, useState } from 'react'
import { cn } from '../../lib/cn'
import { EMOTION_TAGS, MAX_TAGS, MOODS, slugifyTag, tagLabel, type MoodData, type MoodId } from '../../lib/mood'
import { Chip, PillButton, TextInput } from '../ui'
import { RadioGroup, type RadioOption } from './RadioGroup'

const MOOD_OPTIONS: RadioOption<MoodId>[] = MOODS.map((m) => ({
  value: m.id,
  label: m.label,
  tint: m.color,
  content: (
    <span className="flex flex-col items-center gap-0.5 px-1 py-2">
      <span aria-hidden="true" className="text-[26px] leading-none">
        {m.emoji}
      </span>
      <span className="font-label-md text-label-md">{m.label}</span>
    </span>
  ),
}))
const INTENSITY_OPTIONS: RadioOption<number>[] = [1, 2, 3, 4, 5].map((n) => ({ value: n, label: `Intensity ${n} of 5`, content: <span>{n}</span> }))
export const NOTE_MAX = 2000

export interface MoodFormValue {
  mood: MoodId
  intensity?: number
  tags: string[]
  note: string
}

interface Props {
  initial?: Partial<MoodData>
  submitLabel: string
  onSubmit: (v: MoodFormValue) => Promise<boolean>
  onCancel?: () => void
  /** Clear the form after a successful save (the quick-log form). */
  resetOnSave?: boolean
}

/** Mood picker, optional intensity, emotion tags, own tags and a note. Used for logging and for editing. */
export function MoodForm({ initial, submitLabel, onSubmit, onCancel, resetOnSave }: Props) {
  const uid = useId()
  const [mood, setMood] = useState<MoodId | undefined>(initial?.mood)
  const [intensity, setIntensity] = useState<number | undefined>(initial?.intensity)
  const [tags, setTags] = useState<string[]>(initial?.tags ?? [])
  const [note, setNote] = useState(initial?.note ?? '')
  const [custom, setCustom] = useState('')
  const [tagError, setTagError] = useState('')
  const [busy, setBusy] = useState(false)
  const shown = [...EMOTION_TAGS.map(String), ...tags.filter((t) => !(EMOTION_TAGS as readonly string[]).includes(t))]
  const full = tags.length >= MAX_TAGS
  const toggle = (t: string) => setTags((l) => (l.includes(t) ? l.filter((x) => x !== t) : l.length >= MAX_TAGS ? l : [...l, t]))
  const addCustom = () => {
    if (!custom.trim()) return
    const slug = slugifyTag(custom)
    if (!slug) return setTagError('Use letters and numbers, starting with a letter')
    if (!tags.includes(slug) && full) return setTagError(`Up to ${MAX_TAGS} tags`)
    setTagError('')
    setTags((l) => (l.includes(slug) ? l : [...l, slug]))
    setCustom('')
  }
  const save = async () => {
    if (!mood || busy) return
    setBusy(true)
    const ok = await onSubmit({ mood, intensity, tags, note })
    setBusy(false)
    if (ok && resetOnSave) {
      setMood(undefined)
      setIntensity(undefined)
      setTags([])
      setNote('')
    }
  }
  return (
    <div className="flex flex-col gap-space-md">
      <RadioGroup label="Mood" value={mood} options={MOOD_OPTIONS} onChange={setMood} className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-3 xl:grid-cols-5" itemClass="rounded-2xl" />
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-label-lg text-label-lg text-on-surface">How strong? (optional)</span>
          <span className="font-label-sm text-label-sm text-secondary">1 gentle, 5 strong</span>
        </div>
        <RadioGroup label="Intensity" value={intensity} options={INTENSITY_OPTIONS} onChange={setIntensity} allowClear className="flex gap-1.5" itemClass="h-10 flex-1 rounded-full font-label-lg text-label-lg" />
      </div>
      <div className="flex flex-col gap-2">
        <span id={`${uid}-tags`} className="font-label-lg text-label-lg text-on-surface">
          What fits? (optional)
        </span>
        <div role="group" aria-labelledby={`${uid}-tags`} className="flex flex-wrap gap-2">
          {shown.map((t) => (
            <Chip key={t} selected={tags.includes(t)} accent="lavender" disabled={full && !tags.includes(t)} onClick={() => toggle(t)}>
              {tagLabel(t)}
            </Chip>
          ))}
        </div>
        <div className="flex items-end gap-2">
          <TextInput
            label="Add your own"
            className="min-w-0 flex-1"
            value={custom}
            maxLength={40}
            placeholder="e.g. cozy"
            error={tagError || undefined}
            onChange={(e) => {
              setCustom(e.target.value)
              setTagError('')
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addCustom()
              }
            }}
          />
          <PillButton variant="micro" className="mb-0 h-[52px] shrink-0" onClick={addCustom} disabled={full && !custom.trim()}>
            Add tag
          </PillButton>
        </div>
        <span className="font-label-sm text-label-sm text-secondary">
          {tags.length} of {MAX_TAGS} tags
        </span>
      </div>
      <div>
        <label htmlFor={`${uid}-note`} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
          Note (optional)
        </label>
        <textarea
          id={`${uid}-note`}
          value={note}
          maxLength={NOTE_MAX}
          rows={3}
          onChange={(e) => setNote(e.target.value)}
          aria-describedby={`${uid}-count`}
          className="w-full resize-y rounded-2xl border border-hairline bg-surface-container-lowest px-4 py-3 font-body-md text-body-md text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none"
        />
        <p id={`${uid}-count`} className={cn('mt-1 text-right font-label-sm text-label-sm', note.length > NOTE_MAX - 100 ? 'text-error' : 'text-secondary')}>
          {note.length} / {NOTE_MAX}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <PillButton onClick={save} disabled={!mood || busy} className="flex-1">
          {submitLabel}
        </PillButton>
        {onCancel && (
          <PillButton variant="ghost" onClick={onCancel}>
            Cancel
          </PillButton>
        )}
      </div>
      {!mood && <p className="-mt-2 font-label-sm text-label-sm text-secondary">Pick a mood to save.</p>}
    </div>
  )
}
