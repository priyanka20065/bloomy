import { useState } from 'react'
import { Card, PillButton, TextInput } from '../ui'
import { GOAL_LIMITS, validGoals, type ActivityGoals } from '../../lib/fitness'

const FIELDS: { key: keyof ActivityGoals; label: string }[] = [
  { key: 'stepsPerDay', label: 'Steps per day' },
  { key: 'activeMinPerWeek', label: 'Active minutes per week' },
  { key: 'workoutsPerWeek', label: 'Workouts per week' },
]

export function GoalsEditor({ goals, isDefault, onSave }: { goals: ActivityGoals; isDefault: boolean; onSave: (g: ActivityGoals) => Promise<boolean> }) {
  const [raw, setRaw] = useState({ stepsPerDay: String(goals.stepsPerDay), activeMinPerWeek: String(goals.activeMinPerWeek), workoutsPerWeek: String(goals.workoutsPerWeek) })
  const [err, setErr] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaved(false)
    const g: ActivityGoals = { stepsPerDay: Number(raw.stepsPerDay), activeMinPerWeek: Number(raw.activeMinPerWeek), workoutsPerWeek: Number(raw.workoutsPerWeek) }
    if (Object.values(raw).some((v) => !v.trim()) || !validGoals(g)) return setErr('Please use whole numbers inside the ranges shown.')
    setErr(null)
    setSaved(await onSave(g))
  }
  return (
    <Card aria-labelledby="goals-h" className="min-w-0">
      <h3 id="goals-h" className="font-headline-md text-headline-md text-on-surface">
        Your goals
      </h3>
      {isDefault && <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">These are gentle starting goals. Change them whenever you like.</p>}
      <form onSubmit={(e) => void submit(e)} noValidate className="mt-3 flex flex-col gap-3">
        {FIELDS.map(({ key, label }) => (
          <TextInput
            key={key}
            label={`${label} (${GOAL_LIMITS[key][0].toLocaleString()} to ${GOAL_LIMITS[key][1].toLocaleString()})`}
            inputMode="numeric"
            value={raw[key]}
            onChange={(e) => { setRaw((r) => ({ ...r, [key]: e.target.value })); setSaved(false) }}
          />
        ))}
        {err && (
          <p role="alert" className="font-body-sm text-body-sm text-error">
            {err}
          </p>
        )}
        <div className="flex items-center gap-3">
          <PillButton type="submit">Save goals</PillButton>
          {saved && (
            <span role="status" className="font-body-sm text-body-sm text-on-surface-variant">
              Goals saved
            </span>
          )}
        </div>
      </form>
    </Card>
  )
}
