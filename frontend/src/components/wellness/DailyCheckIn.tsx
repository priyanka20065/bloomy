import { useId, useState, type FormEvent } from 'react'
import { cn } from '../../lib/cn'
import { MOODS, METRIC_INFO, cleanWellness, type WellnessData } from '../../lib/wellness'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import { PillButton } from '../ui/PillButton'
import { SectionHeader } from '../ui/SectionHeader'
import { ScaleField, TextAreaField } from './Fields'

/** Same limit `cleanWellness` applies to `notes`. */
export const REFLECTION_MAX = 2000

export const DAILY_CHECK_IN_COPY = Object.freeze({
  title: 'Daily check-in',
  intro: 'A quick personal reflection on how today feels. Just for you, there are no right answers.',
  savedToday: 'Saved today',
  notSavedToday: 'Not saved yet today',
  saved: 'Check-in saved.',
  empty: 'Add at least one answer before saving.',
  tooLong: `Reflection can be at most ${REFLECTION_MAX} characters`,
})

export interface DailyCheckInProps {
  /** The selected day's stored check-in (possibly written by a hub check-in), or null. */
  value: WellnessData | null
  /** The entered values of a failed save, used to restore the form after a remount. */
  draft?: WellnessData | null
  savedToday: boolean
  saving: boolean
  saveError: string | null
  canRetry: boolean
  /** Receives the whole day's data: `value` with only mood, energy, and notes changed. */
  onSave(draft: WellnessData): Promise<boolean> | boolean
  /** Re-sends the failed values; may resolve true on success. */
  onRetry(): void | boolean | Promise<boolean | void>
}

const fields = (d: WellnessData | null | undefined) => ({
  mood: typeof d?.mood === 'string' ? d.mood : undefined,
  energy: typeof d?.energy === 'number' ? d.energy : undefined,
  notes: typeof d?.notes === 'string' ? d.notes : '',
})

/** Hub-neutral check-in: mood, energy, and a short reflection on the existing wellness fields. */
export function DailyCheckIn({ value, draft = null, savedToday, saving, saveError, canRetry, onSave, onRetry }: DailyCheckInProps) {
  const moodLabelId = useId()
  const formErrorId = useId()
  const start = fields(draft ?? value)
  const [mood, setMood] = useState(start.mood)
  const [energy, setEnergy] = useState(start.energy)
  const [notes, setNotes] = useState(start.notes)
  const [dirty, setDirty] = useState(draft !== null)
  const [base, setBase] = useState(value)
  const [errors, setErrors] = useState<{ notes?: string; form?: string }>({})
  const [status, setStatus] = useState<string | null>(null)
  /** Retry re-sends the failed values, so hide it once the user changes them. */
  const [editedAfterError, setEditedAfterError] = useState(false)

  // Stored data arrived or changed: show it unless the user is mid-edit.
  if (value !== base) {
    setBase(value)
    if (!dirty) {
      const next = fields(value)
      setMood(next.mood)
      setEnergy(next.energy)
      setNotes(next.notes)
    }
  }

  const touch = () => {
    setDirty(true)
    setStatus(null)
    if (saveError) setEditedAfterError(true)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (saving) return
    if (notes.length > REFLECTION_MAX) {
      setErrors({ notes: DAILY_CHECK_IN_COPY.tooLong })
      return
    }
    // Start from the stored day so fields written by a hub check-in are kept.
    const next: WellnessData = { ...(value ?? {}) }
    if (mood) next.mood = mood
    else delete next.mood
    if (energy !== undefined) next.energy = energy
    else delete next.energy
    if (notes.trim()) next.notes = notes
    else delete next.notes
    if (Object.keys(cleanWellness(next)).length === 0) {
      setErrors({ form: DAILY_CHECK_IN_COPY.empty })
      return
    }
    setErrors({})
    setStatus(null)
    setEditedAfterError(false)
    const ok = await onSave(next)
    if (ok) {
      setDirty(false)
      setStatus(DAILY_CHECK_IN_COPY.saved)
    }
  }

  async function retry() {
    setStatus(null)
    if ((await onRetry()) === true) {
      setDirty(false)
      setStatus(DAILY_CHECK_IN_COPY.saved)
    }
  }

  const failed = !saving && !!saveError
  const energyInfo = METRIC_INFO.energy

  return (
    <Card className="!rounded-xl !p-space-lg min-w-0">
      <SectionHeader
        icon="edit_note"
        accent="lavender"
        title={DAILY_CHECK_IN_COPY.title}
        right={
          <span
            className={cn(
              'inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 font-label-sm text-label-sm font-bold',
              savedToday ? 'bg-tertiary-container/50 text-on-tertiary-container' : 'bg-surface-container-high text-on-surface-variant',
            )}
          >
            <Icon name={savedToday ? 'check_circle' : 'radio_button_unchecked'} className="text-[14px]" />
            {savedToday ? DAILY_CHECK_IN_COPY.savedToday : DAILY_CHECK_IN_COPY.notSavedToday}
          </span>
        }
      />
      <p className="mb-space-md font-body-md text-body-md text-on-surface-variant">{DAILY_CHECK_IN_COPY.intro}</p>
      <form
        onSubmit={submit}
        noValidate
        aria-label={DAILY_CHECK_IN_COPY.title}
        aria-busy={saving || undefined}
        aria-describedby={errors.form ? formErrorId : undefined}
        className="flex min-w-0 flex-col gap-space-md"
      >
        <div role="radiogroup" aria-labelledby={moodLabelId} className="flex flex-col gap-1.5">
          <span id={moodLabelId} className="font-label-lg text-label-lg text-on-surface">
            Mood
          </span>
          <div className="flex flex-wrap gap-1.5">
            {MOODS.map((m) => {
              const on = mood === m.id
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => {
                    touch()
                    setMood(on ? undefined : m.id)
                  }}
                  className={cn(
                    'h-11 min-w-11 rounded-full border px-4 font-label-md text-label-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary',
                    on ? 'border-primary-container bg-primary-container font-bold text-on-primary-container' : 'border-hairline bg-surface-container-lowest text-on-surface-variant',
                  )}
                >
                  {m.label}
                </button>
              )
            })}
          </div>
        </div>
        <div className="[&_button]:min-h-11 [&_button]:min-w-11">
          <ScaleField
            label={energyInfo.label}
            hint="1 low, 5 high"
            min={energyInfo.min}
            max={energyInfo.max}
            value={energy}
            onChange={(v) => {
              touch()
              setEnergy(v)
            }}
          />
        </div>
        <TextAreaField
          label="Reflection (optional)"
          value={notes}
          maxLength={REFLECTION_MAX + 100}
          error={errors.notes}
          onChange={(e) => {
            touch()
            setNotes(e.target.value)
          }}
        />
        {errors.form && (
          <p id={formErrorId} role="alert" className="font-body-sm text-body-sm text-error">
            {errors.form}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <PillButton type="submit" variant="primary" icon="check" disabled={saving} className="min-h-11">
            {saving ? 'Saving…' : 'Save check-in'}
          </PillButton>
          <p role="status" aria-live="polite" className={cn('font-body-md text-body-md', failed ? 'text-on-surface-variant' : 'text-tertiary')}>
            {failed ? saveError : saving ? 'Saving your check-in…' : status}
          </p>
          {failed && canRetry && !editedAfterError && (
            <PillButton variant="ghost" icon="refresh" onClick={() => void retry()} className="min-h-11">
              Try again
            </PillButton>
          )}
        </div>
      </form>
    </Card>
  )
}
