import { useState, type FormEvent } from 'react'
import { cn } from '../../lib/cn'
import { MOODS, METRIC_INFO, cleanWellness, type Metric, type NutritionKey, type WellnessData } from '../../lib/wellness'
import { Card } from '../ui/Card'
import { PillButton } from '../ui/PillButton'
import { SectionHeader } from '../ui/SectionHeader'
import { TextInput } from '../ui/TextInput'
import { checkNumber, ScaleField, TextAreaField } from './Fields'

type ScaleKey = 'energy' | 'sleepQuality' | 'acne' | 'hairFall' | 'skin' | 'bloating'
type NumKey = 'sleepHours' | 'exerciseMin' | 'steps' | NutritionKey

const SCALES: { key: ScaleKey; hint: string }[] = [
  { key: 'energy', hint: '1 low, 5 high' },
  { key: 'sleepQuality', hint: '1 poor, 5 great' },
  { key: 'acne', hint: '0 none, 3 a lot' },
  { key: 'hairFall', hint: '0 none, 3 a lot' },
  { key: 'skin', hint: '0 none, 3 a lot' },
  { key: 'bloating', hint: '0 none, 3 a lot' },
]
const NUMS: { key: NumKey; label: string; step: string }[] = [
  { key: 'sleepHours', label: 'Sleep (hours)', step: '0.25' },
  { key: 'exerciseMin', label: 'Exercise (minutes)', step: '1' },
  { key: 'steps', label: 'Steps', step: '1' },
  { key: 'veg', label: 'Vegetable servings', step: '0.5' },
  { key: 'sugaryDrinks', label: 'Sugary drinks', step: '1' },
  { key: 'friedMeals', label: 'Fried meals', step: '1' },
  { key: 'alcoholUnits', label: 'Alcohol units', step: '1' },
]

/** Which fields each hub shows. Fields a hub hides keep whatever is already stored for the day. */
const SHOW: Record<'pcos' | 'liver', { scales: ScaleKey[]; nums: NumKey[] }> = {
  pcos: { scales: ['energy', 'sleepQuality', 'acne', 'hairFall', 'skin', 'bloating'], nums: ['sleepHours', 'exerciseMin', 'veg', 'sugaryDrinks', 'friedMeals'] },
  liver: { scales: ['energy', 'sleepQuality'], nums: ['sleepHours', 'exerciseMin', 'steps', 'veg', 'sugaryDrinks', 'friedMeals', 'alcoholUnits'] },
}

const NUTRITION: string[] = ['veg', 'sugaryDrinks', 'friedMeals', 'alcoholUnits']
const read = (d: WellnessData | null, k: NumKey): string => {
  const v = NUTRITION.includes(k) ? d?.nutrition?.[k as NutritionKey] : (d as Record<string, unknown> | null)?.[k]
  return typeof v === 'number' ? String(v) : ''
}

interface Props {
  hub: 'pcos' | 'liver'
  date: string
  initial: WellnessData | null
  busy: boolean
  onSave: (data: WellnessData) => Promise<boolean>
}

/** Daily check-in shared by both hubs. Saving the same day again updates it. */
export function CheckInCard({ hub, date, initial, busy, onSave }: Props) {
  const show = SHOW[hub]
  const [scales, setScales] = useState<Partial<Record<ScaleKey, number>>>(() => Object.fromEntries(SCALES.map((s) => [s.key, (initial as Record<string, unknown> | null)?.[s.key]]).filter(([, v]) => typeof v === 'number')))
  const [nums, setNums] = useState<Record<string, string>>(() => Object.fromEntries(NUMS.map((n) => [n.key, read(initial, n.key)])))
  const [mood, setMood] = useState<string | undefined>(initial?.mood)
  const [notes, setNotes] = useState(initial?.notes ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [status, setStatus] = useState<string | null>(null)
  const editing = initial !== null

  const touch = () => setStatus(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const errs: Record<string, string> = {}
    for (const n of show.nums) {
      const info = METRIC_INFO[n as Metric]
      const msg = checkNumber(nums[n] ?? '', info.label, info.min, info.max, info.integer)
      if (msg) errs[n] = msg
    }
    if (notes.length > 2000) errs.notes = 'Notes can be at most 2000 characters'
    setErrors(errs)
    if (Object.keys(errs).length) return
    const next: WellnessData = { ...(initial ?? {}), nutrition: { ...(initial?.nutrition ?? {}) } }
    for (const k of show.scales) {
      if (scales[k] === undefined) delete next[k]
      else next[k] = scales[k]
    }
    for (const k of show.nums) {
      const raw = (nums[k] ?? '').trim()
      if (NUTRITION.includes(k)) {
        if (raw) next.nutrition![k as NutritionKey] = Number(raw)
        else delete next.nutrition![k as NutritionKey]
      } else if (raw) (next as Record<string, unknown>)[k] = Number(raw)
      else delete (next as Record<string, unknown>)[k]
    }
    if (mood) next.mood = mood
    else delete next.mood
    if (notes.trim()) next.notes = notes
    else delete next.notes
    if (Object.keys(cleanWellness(next)).length === 0) {
      setErrors({ form: 'Add at least one answer before saving.' })
      return
    }
    const ok = await onSave(next)
    setStatus(ok ? (editing ? 'Check-in updated.' : 'Check-in saved.') : null)
  }

  return (
    <Card className="!rounded-xl !p-space-lg">
      <SectionHeader icon="edit_note" accent={hub === 'pcos' ? 'lavender' : 'sage'} title="Today's check-in" right={editing ? <span className="rounded-full bg-tertiary-container/50 px-2.5 py-1 font-label-sm text-label-sm font-bold text-on-tertiary-container">Logged today</span> : undefined} />
      <form onSubmit={submit} noValidate aria-label={`Wellness check-in for ${date}`} className="flex flex-col gap-space-md">
        <div className="grid grid-cols-1 gap-space-md sm:grid-cols-2">
          {show.scales.map((k) => {
            const s = SCALES.find((x) => x.key === k)!
            const info = METRIC_INFO[k]
            return <ScaleField key={k} label={info.label} hint={s.hint} min={info.min} max={info.max} value={scales[k]} onChange={(v) => { touch(); setScales((o) => ({ ...o, [k]: v })) }} />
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
                  onClick={() => { touch(); setMood(on ? undefined : m.id) }}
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
        <div className="grid grid-cols-1 gap-space-md sm:grid-cols-2">
          {show.nums.map((k) => {
            const n = NUMS.find((x) => x.key === k)!
            return (
              <TextInput
                key={k}
                label={n.label}
                type="number"
                inputMode="decimal"
                step={n.step}
                min={METRIC_INFO[k as Metric].min}
                max={METRIC_INFO[k as Metric].max}
                value={nums[k] ?? ''}
                error={errors[k]}
                onChange={(e) => { touch(); setNums((o) => ({ ...o, [k]: e.target.value })) }}
              />
            )
          })}
        </div>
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
