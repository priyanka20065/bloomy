import { useId, useState } from 'react'
import { cn } from '../../lib/cn'
import { HHMM } from '../../lib/profile'
import { REMINDER_TYPES, type ReminderType } from '../../lib/reminders/copy'
import { TYPE_SWITCH } from '../../lib/reminders/occurrences'
import { DEFAULT_PLANNER_TIME, type NotificationPrefs } from '../../lib/reminders/prefs'

// Fixed UI copy for the Reminder_Type switches and the Planner_Reminder_Time field (Requirements
// 3.5, 3.6). Generated_Copy only: English, no diagnosis, prescription, dose, or treatment advice.

/** Visible label per Reminder_Type; each names its Reminder_Type. */
export const TYPE_LABEL: Readonly<Record<ReminderType, string>> = Object.freeze({
  appointments: 'Appointments',
  medicines: 'Medicines',
  planner: 'Planner',
  water: 'Water',
  bedtime: 'Bedtime',
  habits: 'Habits',
})

/** Short hint per Reminder_Type, linked to its switch with `aria-describedby`. */
export const TYPE_HINT: Readonly<Record<ReminderType, string>> = Object.freeze({
  appointments: 'Before each saved appointment.',
  medicines: 'At the routine times saved on the Medicines screen.',
  planner: 'Once a day while today has open items in your week plan.',
  water: 'Also uses the schedule saved on the Hydration screen.',
  bedtime: 'Also uses the schedule saved on the Sleep screen.',
  habits: 'At the time saved on each habit, until it is done.',
})

export const SWITCHES_HEADING = 'Reminder types'
export const SWITCH_ON = 'On'
export const SWITCH_OFF = 'Off'
export const PLANNER_TIME_LABEL = 'Planner reminder time'
export const PLANNER_TIME_HINT = `Used for the Planner reminder. ${DEFAULT_PLANNER_TIME} when not set.`
export const PLANNER_TIME_ERROR = 'Enter a time as HH:mm, for example 08:00.'

export interface ReminderTypeSwitchesProps {
  prefs: NotificationPrefs
  /** Called with only the changed key(s); the parent merges with `withChange` and saves. */
  onChange: (change: Partial<NotificationPrefs>) => void
  /** Turns every control off (real `disabled`). */
  disabled?: boolean
  /** A save is in flight: controls stay focusable but ignore activation. */
  pending?: boolean
  /** Field error for the Planner_Reminder_Time, e.g. from a failed save. */
  error?: string
}

export function ReminderTypeSwitches({ prefs, onChange, disabled = false, pending = false, error }: ReminderTypeSwitchesProps) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)
  const inert = disabled || pending
  const stored = HHMM.test(prefs.plannerTime) ? prefs.plannerTime : DEFAULT_PLANNER_TIME
  const timeError = localError ?? error
  const timeId = `${id}-time`

  const commitTime = (raw: string) => {
    if (!HHMM.test(raw)) {
      setDraft(raw)
      setLocalError(PLANNER_TIME_ERROR)
      return
    }
    setDraft(null)
    setLocalError(null)
    if (!inert && raw !== prefs.plannerTime) onChange({ plannerTime: raw })
  }

  return (
    <section aria-labelledby={`${id}-heading`} aria-busy={pending || undefined} className="flex min-w-0 flex-col gap-3">
      <h2 id={`${id}-heading`} className="font-title-md text-title-md text-on-surface">
        {SWITCHES_HEADING}
      </h2>
      <ul className="flex flex-col divide-y divide-hairline">
        {REMINDER_TYPES.map((type) => {
          const key = TYPE_SWITCH[type]
          const on = prefs[key] === true
          const labelId = `${id}-${type}-label`
          const hintId = `${id}-${type}-hint`
          return (
            <li key={type} className="flex min-w-0 items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p id={labelId} className="font-label-lg text-label-lg text-on-surface">
                  {TYPE_LABEL[type]}
                </p>
                <p id={hintId} className="font-body-sm text-body-sm text-on-surface-variant">
                  {TYPE_HINT[type]}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-labelledby={labelId}
                aria-describedby={hintId}
                aria-disabled={pending && !disabled ? true : undefined}
                disabled={disabled}
                onClick={() => {
                  if (!inert) onChange({ [key]: !on } as Partial<NotificationPrefs>)
                }}
                className={cn(
                  'inline-flex min-h-11 min-w-[72px] shrink-0 items-center justify-center gap-1.5 rounded-full border px-3 font-label-lg text-label-lg transition-colors motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60',
                  on ? 'border-primary-container bg-primary-container text-on-primary-container' : 'border-hairline bg-surface-container-lowest text-on-surface-variant',
                )}
              >
                <span aria-hidden="true" className={cn('h-2.5 w-2.5 rounded-full', on ? 'bg-on-primary-container' : 'border border-current')} />
                {on ? SWITCH_ON : SWITCH_OFF}
              </button>
            </li>
          )
        })}
      </ul>
      <div className="min-w-0">
        <label htmlFor={timeId} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
          {PLANNER_TIME_LABEL}
        </label>
        <p id={`${timeId}-hint`} className="mb-1.5 font-body-sm text-body-sm text-on-surface-variant">
          {PLANNER_TIME_HINT}
        </p>
        <input
          id={timeId}
          type="time"
          value={draft ?? stored}
          disabled={disabled}
          readOnly={pending && !disabled}
          aria-invalid={timeError ? true : undefined}
          aria-describedby={timeError ? `${timeId}-hint ${timeId}-error` : `${timeId}-hint`}
          onChange={(e) => commitTime(e.target.value)}
          onBlur={(e) => commitTime(e.target.value)}
          className={cn(
            'h-[52px] w-full max-w-[12rem] rounded-2xl border bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60',
            timeError ? 'border-error' : 'border-hairline',
          )}
        />
        {timeError && (
          <p id={`${timeId}-error`} role="alert" className="mt-1 font-body-sm text-body-sm text-error">
            {timeError}
          </p>
        )}
      </div>
    </section>
  )
}
