import { useState } from 'react'
import { Card, PillButton, ProgressRing, TextInput } from '../ui'
import { estimateDistanceKm, goalProgress, prepareSteps, type ActivityGoals, type StepsData, type WeekStats } from '../../lib/fitness'

const n0 = (n: number) => Math.round(n).toLocaleString()

function StepsForm({ initial, onSave }: { initial: number; onSave: (d: StepsData) => Promise<boolean> }) {
  const [steps, setSteps] = useState(initial ? String(initial) : '')
  const [km, setKm] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const est = steps.trim() && /^\d+$/.test(steps.trim()) ? estimateDistanceKm(Number(steps)) : null
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaved(false)
    const p = prepareSteps(steps, km)
    if ('error' in p) return setErr(p.error)
    setErr(null)
    setSaved(await onSave(p.data))
  }
  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
        <TextInput label="Steps today" inputMode="numeric" value={steps} error={err ?? undefined} onChange={(e) => { setSteps(e.target.value); setSaved(false) }} />
        <TextInput label="Distance walked in km (optional)" inputMode="decimal" value={km} onChange={(e) => { setKm(e.target.value); setSaved(false) }} />
      </div>
      {est !== null && !km.trim() && <p className="font-body-sm text-body-sm text-on-surface-variant">≈ {est} km (estimate)</p>}
      <div className="flex items-center gap-3">
        <PillButton type="submit">Save steps</PillButton>
        {saved && (
          <span role="status" className="font-body-sm text-body-sm text-on-surface-variant">
            Saved
          </span>
        )}
      </div>
    </form>
  )
}

/** Today's steps entry, the two rings and this week's numbers. */
export function TodayCard({ steps, activeToday, week, goals, onSaveSteps }: { steps: number; activeToday: number; week: WeekStats; goals: ActivityGoals; onSaveSteps: (d: StepsData) => Promise<boolean> }) {
  const dailyMinTarget = Math.max(1, Math.round(goals.activeMinPerWeek / 7))
  return (
    <Card aria-labelledby="today-h" className="min-w-0">
      <h3 id="today-h" className="font-headline-md text-headline-md text-on-surface">
        Today
      </h3>
      <div className="mt-3 flex flex-wrap justify-around gap-4">
        <div className="flex flex-col items-center gap-1">
          <ProgressRing value={goalProgress(steps, goals.stepsPerDay)} label="Steps progress" color="text-primary">
            <span className="font-label-lg text-label-lg text-on-surface">{n0(steps)}</span>
          </ProgressRing>
          <p className="font-label-sm text-label-sm text-secondary">of {n0(goals.stepsPerDay)} steps</p>
        </div>
        <div className="flex flex-col items-center gap-1">
          <ProgressRing value={goalProgress(activeToday, dailyMinTarget)} label="Active minutes today" color="text-secondary">
            <span className="font-label-lg text-label-lg text-on-surface">{activeToday}</span>
          </ProgressRing>
          <p className="font-label-sm text-label-sm text-secondary">active min today</p>
        </div>
      </div>
      <div className="mt-4">
        <StepsForm key={steps} initial={steps} onSave={onSaveSteps} />
      </div>
      <h4 className="mt-5 font-label-lg text-label-lg text-on-surface">This week</h4>
      <dl className="mt-2 flex flex-col gap-2 font-body-md text-body-md text-on-surface-variant">
        <div className="flex flex-col gap-1">
          <div className="flex justify-between gap-2">
            <dt>Active minutes</dt>
            <dd>
              {week.activeMin} / {goals.activeMinPerWeek}
            </dd>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-surface-container-high" role="progressbar" aria-label="Weekly active minutes" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(goalProgress(week.activeMin, goals.activeMinPerWeek) * 100)}>
            <div className="h-full rounded-full bg-primary-container" style={{ width: `${Math.round(goalProgress(week.activeMin, goals.activeMinPerWeek) * 100)}%` }} />
          </div>
        </div>
        <div className="flex justify-between gap-2">
          <dt>Workouts</dt>
          <dd>
            {week.workouts} / {goals.workoutsPerWeek}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt>Average steps per day</dt>
          <dd>{week.avgSteps === null ? 'No steps yet' : n0(week.avgSteps)}</dd>
        </div>
      </dl>
    </Card>
  )
}
