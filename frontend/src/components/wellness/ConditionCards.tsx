import { useState, type FormEvent } from 'react'
import { cn } from '../../lib/cn'
import { symptomLabel, type ConditionHubConfig } from '../../lib/conditionHubs'
import { MOODS, METRIC_INFO, cleanWellness, metricValue, type Metric, type WellnessData, type WellnessEntry } from '../../lib/wellness'
import { Card } from '../ui/Card'
import { PillButton } from '../ui/PillButton'
import { SectionHeader } from '../ui/SectionHeader'
import { EmptyState } from '../ui/States'
import { TextInput } from '../ui/TextInput'
import { checkNumber, ScaleField, TextAreaField } from './Fields'
import { fmtDate } from './NotesCard'

type NumKey = 'sleepHours' | 'exerciseMin' | 'steps' | 'glucose_mg_dl' | 'systolic' | 'diastolic' | 'headache_level'

const SCALE_HINT = { energy: '1 low, 5 high', sleepQuality: '1 poor, 5 great' } as const
const NUM_LABEL: Record<NumKey, { label: string; step: string }> = {
  sleepHours: { label: 'Sleep (hours)', step: '0.25' },
  exerciseMin: { label: 'Exercise (minutes)', step: '1' },
  steps: { label: 'Steps', step: '1' },
  glucose_mg_dl: { label: 'Glucose reading (mg/dL)', step: 'any' },
  systolic: { label: 'Systolic (mmHg)', step: '1' },
  diastolic: { label: 'Diastolic (mmHg)', step: '1' },
  headache_level: { label: 'Headache level (0 to 10)', step: '1' },
}

const read = (d: WellnessData | null, k: NumKey): string => {
  const v = d?.[k]
  return typeof v === 'number' ? String(v) : ''
}

/** A hand-entered reading exactly as stored, with its unit and no judgement. */
export function formatReading(m: Metric, v: number): string {
  const unit = METRIC_INFO[m].unit
  return unit.startsWith('/') ? `${v}${unit}` : `${v} ${unit}`
}

interface CheckInProps {
  config: ConditionHubConfig
  date: string
  initial: WellnessData | null
  busy: boolean
  onSave: (data: WellnessData) => Promise<boolean>
}

/**
 * Daily check-in of a condition hub. The day's record is shared with the other hubs, so everything already stored
 * is kept, `hub` is set to this hub, and only this hub's own symptom list is written.
 */
export function ConditionCheckIn({ config, date, initial, busy, onSave }: CheckInProps) {
  const numKeys: NumKey[] = [...config.nums, ...(config.readings as NumKey[])]
  const sameHub = initial?.hub === config.key
  const [scales, setScales] = useState<Partial<Record<'energy' | 'sleepQuality', number>>>(() => ({
    energy: typeof initial?.energy === 'number' ? initial.energy : undefined,
    sleepQuality: typeof initial?.sleepQuality === 'number' ? initial.sleepQuality : undefined,
  }))
  const [nums, setNums] = useState<Record<string, string>>(() => Object.fromEntries(numKeys.map((k) => [k, read(initial, k)])))
  const [mood, setMood] = useState<string | undefined>(initial?.mood)
  const [symptoms, setSymptoms] = useState<string[]>(() => (sameHub && Array.isArray(initial?.symptoms) ? initial.symptoms : []))
  const [notes, setNotes] = useState(initial?.notes ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [status, setStatus] = useState<string | null>(null)
  // The day's record may hold another hub's answers; this hub counts as logged only once it saved here.
  const editing = sameHub
  const touch = () => setStatus(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const errs: Record<string, string> = {}
    for (const k of numKeys) {
      const info = METRIC_INFO[k]
      const whole = info.integer || k === 'steps'
      const msg = checkNumber(nums[k] ?? '', NUM_LABEL[k].label.replace(/ \(.*\)$/, ''), info.min, info.max, whole)
      if (msg) errs[k] = msg
    }
    if (notes.length > 2000) errs.notes = 'Notes can be at most 2000 characters'
    setErrors(errs)
    if (Object.keys(errs).length) return
    const next: WellnessData = { ...(initial ?? {}), hub: config.key }
    for (const k of config.scales) {
      if (scales[k] === undefined) delete next[k]
      else next[k] = scales[k]
    }
    for (const k of numKeys) {
      const raw = (nums[k] ?? '').trim()
      if (raw) next[k] = Number(raw)
      else delete next[k]
    }
    if (mood) next.mood = mood
    else delete next.mood
    if (symptoms.length) next.symptoms = symptoms
    else delete next.symptoms
    if (notes.trim()) next.notes = notes
    else delete next.notes
    const clean = cleanWellness(next)
    if (Object.keys(clean).every((k) => k === 'hub')) {
      setErrors({ form: 'Add at least one answer before saving.' })
      return
    }
    const ok = await onSave(next)
    setStatus(ok ? (editing ? 'Check-in updated.' : 'Check-in saved.') : null)
  }

  const toggle = (id: string) => {
    touch()
    setSymptoms((cur) => (cur.includes(id) ? cur.filter((s) => s !== id) : [...cur, id]))
  }

  return (
    <Card className="!rounded-xl !p-space-lg">
      <SectionHeader
        icon="edit_note"
        accent={config.accent}
        title="Today's check-in"
        right={editing ? <span className="rounded-full bg-tertiary-container/50 px-2.5 py-1 font-label-sm text-label-sm font-bold text-on-tertiary-container">Logged today</span> : undefined}
      />
      <form onSubmit={submit} noValidate aria-label={`${config.title} check-in for ${date}`} className="flex flex-col gap-space-md">
        <div className="grid grid-cols-1 gap-space-md sm:grid-cols-2">
          {config.scales.map((k) => {
            const info = METRIC_INFO[k]
            return (
              <ScaleField
                key={k}
                label={info.label}
                hint={SCALE_HINT[k]}
                min={info.min}
                max={info.max}
                value={scales[k]}
                onChange={(v) => {
                  touch()
                  setScales((o) => ({ ...o, [k]: v }))
                }}
              />
            )
          })}
        </div>
        <div role="radiogroup" aria-label="Mood" className="flex flex-col gap-1.5">
          <span className="font-label-lg text-label-lg text-on-surface">Mood</span>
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
                    'h-9 rounded-full border px-3.5 font-label-md text-label-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary',
                    on ? 'border-primary-container bg-primary-container font-bold text-on-primary-container' : 'border-hairline bg-surface-container-lowest text-on-surface-variant',
                  )}
                >
                  {m.label}
                </button>
              )
            })}
          </div>
        </div>
        <div role="group" aria-label="Symptoms today" className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-label-lg text-label-lg text-on-surface">What did you notice today?</span>
            <span className="font-label-sm text-label-sm text-secondary">Tap any that fit</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {config.symptoms.map((s) => {
              const on = symptoms.includes(s.id)
              return (
                <button
                  key={s.id}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => toggle(s.id)}
                  className={cn(
                    'h-9 rounded-full border px-3.5 font-label-md text-label-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary',
                    on ? 'border-primary-container bg-primary-container font-bold text-on-primary-container' : 'border-hairline bg-surface-container-lowest text-on-surface-variant',
                  )}
                >
                  {s.label}
                </button>
              )
            })}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-space-md sm:grid-cols-2">
          {numKeys.map((k) => (
            <TextInput
              key={k}
              label={NUM_LABEL[k].label}
              type="number"
              inputMode="decimal"
              step={NUM_LABEL[k].step}
              min={METRIC_INFO[k].min}
              max={METRIC_INFO[k].max}
              value={nums[k] ?? ''}
              error={errors[k]}
              onChange={(e) => {
                touch()
                setNums((o) => ({ ...o, [k]: e.target.value }))
              }}
            />
          ))}
        </div>
        {config.readings.length > 0 && <p className="font-label-sm text-label-sm text-secondary">Readings are saved exactly as you type them. Bloomly does not judge them.</p>}
        <TextAreaField label="Notes (optional)" value={notes} maxLength={2100} error={errors.notes} onChange={(e) => { touch(); setNotes(e.target.value) }} />
        {errors.form && (
          <p role="alert" className="font-body-sm text-body-sm text-error">
            {errors.form}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <PillButton type="submit" variant="primary" icon="check" disabled={busy}>
            {editing ? 'Update check-in' : 'Save check-in'}
          </PillButton>
          {status && (
            <p role="status" className="font-body-md text-body-md text-tertiary">
              {status}
            </p>
          )}
        </div>
      </form>
    </Card>
  )
}

/** Recent readings and symptoms exactly as logged, newest first. No labels, no ranges, no colours. */
export function RecentEntriesCard({ config, entries, today }: { config: ConditionHubConfig; entries: WellnessEntry[]; today: string }) {
  const rows = entries
    .filter((e) => e.date <= today)
    .map((e) => {
      const readings = config.readings.flatMap((m) => {
        const v = metricValue(e, m)
        return v === undefined ? [] : [`${METRIC_INFO[m].label}: ${formatReading(m, v)}`]
      })
      const symptoms = e.hub === config.key && Array.isArray(e.symptoms) ? e.symptoms.map(symptomLabel) : []
      return { date: e.date, readings, symptoms }
    })
    .filter((r) => r.readings.length > 0 || r.symptoms.length > 0)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 14)
  return (
    <Card className="!rounded-xl !p-space-lg" aria-label="Recent entries">
      <SectionHeader icon="history" accent="mist" title="Recent entries" />
      {rows.length === 0 ? (
        <EmptyState bunny={false} title="Nothing logged yet" description={config.readings.length ? 'Readings and symptoms you add in a check-in show up here, exactly as you entered them.' : 'Symptoms you add in a check-in show up here.'} />
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.date} className="rounded-2xl bg-surface-container-low p-3">
              <span className="block font-label-sm text-label-sm text-secondary">{fmtDate(r.date)}</span>
              {r.readings.map((t) => (
                <span key={t} className="block font-body-md text-body-md text-on-surface">
                  {t}
                </span>
              ))}
              {r.symptoms.length > 0 && <span className="block font-body-md text-body-md text-on-surface-variant">Noticed: {r.symptoms.join(', ')}</span>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
