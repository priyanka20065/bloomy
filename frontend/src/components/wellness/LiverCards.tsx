import { useState, type FormEvent } from 'react'
import { parseISO } from '../../lib/dates'
import type { WaterDay, WeightData } from '../../lib/hooks/useWellnessHub'
import { ISO_DATE } from '../../lib/profile'
import type { RecordView } from '../../lib/records'
import { metricValue, windowDays, type WeightSummary, type WellnessEntry } from '../../lib/wellness'
import { Card } from '../ui/Card'
import { ProgressBar } from '../ui/ProgressBar'
import { PillButton } from '../ui/PillButton'
import { SectionHeader } from '../ui/SectionHeader'
import { TextInput } from '../ui/TextInput'
import { Chart } from './Chart'
import { checkNumber, ConfirmDelete } from './Fields'
import { fmtDate } from './NotesCard'

const dayLabel = (iso: string) => parseISO(iso).toLocaleDateString(undefined, { weekday: 'short' })

export function HydrationCard({ water, goalMl, today }: { water: WaterDay[] | null; goalMl: number; today: string }) {
  const todayMl = water?.find((d) => d.date === today)?.ml ?? 0
  return (
    <Card className="!rounded-xl !p-space-lg" aria-label="Hydration">
      <SectionHeader icon="water_drop" accent="mist" title="Hydration" right={<span className="font-label-sm text-label-sm text-secondary">From your water log</span>} />
      {water === null ? (
        <p className="rounded-2xl bg-surface-container-low p-3 font-body-md text-body-md text-on-surface-variant">Your water log could not be loaded right now. It will show up here when it is back.</p>
      ) : (
        <>
          <p className="mb-2 font-body-md text-body-md text-on-surface">
            Today: <strong>{todayMl.toLocaleString()} ml</strong> of {goalMl.toLocaleString()} ml
          </p>
          <ProgressBar value={todayMl / goalMl} label="Today's water" className="mb-3" />
          <Chart title="Water over the last 7 days" unit="ml" max={Math.max(goalMl, ...water.map((d) => d.ml))} points={water.map((d) => ({ label: dayLabel(d.date), value: d.ml > 0 ? d.ml : null }))} />
        </>
      )}
    </Card>
  )
}

export function ActivityCard({ entries, today }: { entries: WellnessEntry[]; today: string }) {
  const days = windowDays(today, 7)
  const by = new Map(entries.map((e) => [e.date, e]))
  const series = (m: 'steps' | 'exerciseMin') => days.map((d) => ({ label: dayLabel(d), value: by.get(d) ? (metricValue(by.get(d)!, m) ?? null) : null }))
  return (
    <Card className="!rounded-xl !p-space-lg" aria-label="Steps and exercise">
      <SectionHeader icon="directions_walk" accent="peach" title="Steps and exercise" right={<span className="font-label-sm text-label-sm text-secondary">Last 7 days</span>} />
      <div className="grid grid-cols-1 gap-space-md sm:grid-cols-2">
        <Chart title="Daily steps" unit="steps" points={series('steps')} />
        <Chart title="Exercise minutes" unit="min" points={series('exerciseMin')} />
      </div>
    </Card>
  )
}

interface WeightApi {
  create: (date: string, data: WeightData) => Promise<RecordView<WeightData> | null>
  remove: (id: string) => Promise<boolean>
}

/** Optional weight log. Only a trend line and the numbers, no targets or judgement. */
export function WeightCard({ weight, today, api }: { weight: WeightSummary | null; today: string; api: WeightApi }) {
  const [kg, setKg] = useState('')
  const [date, setDate] = useState(today)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (!kg.trim()) errs.kg = 'Enter your weight in kg'
    else errs.kg = checkNumber(kg, 'Weight', 20, 400, false) ?? ''
    if (!errs.kg) delete errs.kg
    if (!ISO_DATE.test(date)) errs.date = 'Pick a date'
    setErrors(errs)
    if (Object.keys(errs).length) return
    setBusy(true)
    const saved = await api.create(date, { kg: Number(kg) })
    setBusy(false)
    if (saved) setKg('')
  }
  const recent = weight ? [...weight.points].reverse().slice(0, 5) : []
  return (
    <Card className="!rounded-xl !p-space-lg" aria-label="Weight trend">
      <SectionHeader icon="monitor_weight" accent="sage" title="Weight (optional)" />
      <form onSubmit={submit} noValidate aria-label="Add weight" className="mb-space-md grid grid-cols-1 items-start gap-space-sm sm:grid-cols-[1fr_1fr_auto]">
        <TextInput label="Weight (kg)" type="number" inputMode="decimal" step="0.1" value={kg} error={errors.kg} onChange={(e) => setKg(e.target.value)} />
        <TextInput label="Weigh-in date" type="date" value={date} error={errors.date} onChange={(e) => setDate(e.target.value)} />
        <PillButton type="submit" variant="primary" icon="add" className="sm:mt-7" disabled={busy}>
          Add weight
        </PillButton>
      </form>
      {weight === null ? (
        <p className="rounded-2xl bg-surface-container-low p-3 font-body-md text-body-md text-on-surface-variant">Skip this if you prefer. Add a weigh-in whenever you like to see a gentle trend.</p>
      ) : (
        <>
          <p className="mb-2 font-body-md text-body-md text-on-surface">
            Latest: <strong>{weight.latest.kg} kg</strong> on {fmtDate(weight.latest.date)}
            {weight.points.length > 1 && ` (${weight.change === 0 ? 'no change' : `${weight.change > 0 ? 'up' : 'down'} ${Math.round(Math.abs(weight.change) * 10) / 10} kg`} since ${fmtDate(weight.points[0].date)})`}
          </p>
          {weight.points.length > 1 && <Chart kind="line" title="Weight over time" unit="kg" points={weight.points.map((p) => ({ label: fmtDate(p.date), value: p.kg }))} />}
          <ul className="mt-2 flex flex-col gap-1">
            {recent.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 rounded-xl bg-surface-container-low px-2.5 py-1.5 font-body-sm text-body-sm text-on-surface">
                <span>
                  {fmtDate(p.date)}: {p.kg} kg
                </span>
                <ConfirmDelete what={`weight of ${fmtDate(p.date)}`} onConfirm={() => void api.remove(p.id)} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  )
}
