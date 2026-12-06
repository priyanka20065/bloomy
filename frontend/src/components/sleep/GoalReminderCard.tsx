import { useState, type FormEvent } from 'react'
import type { BedtimeReminder } from '../../lib/profile'
import { isHHMM, validGoal, durationLabel } from '../../lib/sleep'
import { Card } from '../ui/Card'
import { PillButton } from '../ui/PillButton'
import { SectionHeader } from '../ui/SectionHeader'
import { TextInput } from '../ui/TextInput'

interface Props {
  goalMin: number
  reminder: BedtimeReminder
  onGoal: (min: number) => Promise<boolean>
  onReminder: (r: BedtimeReminder) => Promise<boolean>
}

/** Sleep goal (4 to 12 h) and bedtime reminder. Both PATCH the profile. */
export function GoalReminderCard({ goalMin, reminder, onGoal, onReminder }: Props) {
  const [h, setH] = useState(String(Math.floor(goalMin / 60)))
  const [m, setM] = useState(String(goalMin % 60))
  const [goalErr, setGoalErr] = useState<string | null>(null)
  const [goalOk, setGoalOk] = useState(false)
  const [on, setOn] = useState(reminder.enabled)
  const [time, setTime] = useState(reminder.time)
  const [before, setBefore] = useState(String(reminder.minutesBefore))
  const [remErr, setRemErr] = useState<string | null>(null)
  const [remOk, setRemOk] = useState(false)

  async function saveGoal(e: FormEvent) {
    e.preventDefault()
    setGoalOk(false)
    const total = Number(h || 0) * 60 + Number(m || 0)
    if (!validGoal(total)) {
      setGoalErr('Choose a goal between 4 and 12 hours')
      return
    }
    setGoalErr(null)
    setGoalOk(await onGoal(total))
  }
  async function saveReminder(e: FormEvent) {
    e.preventDefault()
    setRemOk(false)
    const mins = Number(before)
    if (!isHHMM(time)) return setRemErr('Pick a reminder time')
    if (before.trim() === '' || !Number.isInteger(mins) || mins < 0 || mins > 120) return setRemErr('Minutes before must be a whole number from 0 to 120')
    setRemErr(null)
    setRemOk(await onReminder({ enabled: on, time, minutesBefore: mins }))
  }
  return (
    <Card className="!rounded-xl !p-space-lg">
      <SectionHeader icon="flag" accent="lavender" title="Sleep goal and reminder" />
      <form onSubmit={saveGoal} noValidate aria-label="Sleep goal" className="flex flex-col gap-space-sm">
        <div className="grid grid-cols-2 gap-space-md">
          <TextInput label="Goal hours" type="number" inputMode="numeric" min={4} max={12} value={h} onChange={(e) => { setGoalOk(false); setH(e.target.value) }} />
          <TextInput label="Goal minutes" type="number" inputMode="numeric" min={0} max={59} value={m} onChange={(e) => { setGoalOk(false); setM(e.target.value) }} />
        </div>
        <p className="font-body-sm text-body-sm text-on-surface-variant">Current goal: {durationLabel(goalMin)}</p>
        {goalErr && (
          <p role="alert" className="font-body-sm text-body-sm text-error">
            {goalErr}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <PillButton type="submit" variant="compact" icon="check">
            Save goal
          </PillButton>
          {goalOk && (
            <p role="status" className="font-body-md text-body-md text-tertiary">
              Goal saved.
            </p>
          )}
        </div>
      </form>
      <hr className="my-space-md border-hairline" />
      <form onSubmit={saveReminder} noValidate aria-label="Bedtime reminder" className="flex flex-col gap-space-sm">
        <label className="flex min-h-10 items-center justify-between gap-3 font-label-lg text-label-lg text-on-surface">
          Bedtime reminder
          <input type="checkbox" role="switch" checked={on} onChange={(e) => { setRemOk(false); setOn(e.target.checked) }} className="h-6 w-6 accent-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" />
        </label>
        <div className="grid grid-cols-1 gap-space-md min-[400px]:grid-cols-2">
          <TextInput label="Bedtime" type="time" value={time} onChange={(e) => { setRemOk(false); setTime(e.target.value) }} />
          <TextInput label="Remind me (minutes before)" type="number" inputMode="numeric" min={0} max={120} value={before} onChange={(e) => { setRemOk(false); setBefore(e.target.value) }} />
        </div>
        {remErr && (
          <p role="alert" className="font-body-sm text-body-sm text-error">
            {remErr}
          </p>
        )}
        <p className="font-body-sm text-body-sm text-on-surface-variant">Bloomly can remind you before bedtime while the app is open once you turn on reminders in Reminders settings (account menu).</p>
        <div className="flex flex-wrap items-center gap-3">
          <PillButton type="submit" variant="compact" icon="check">
            Save reminder
          </PillButton>
          {remOk && (
            <p role="status" className="font-body-md text-body-md text-tertiary">
              Reminder saved.
            </p>
          )}
        </div>
      </form>
    </Card>
  )
}
