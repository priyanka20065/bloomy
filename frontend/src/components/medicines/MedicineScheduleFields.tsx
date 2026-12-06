import { useEffect, useRef } from 'react'
import { compareLocalDays, parseLocalDate } from '../../lib/careTime'
import { cn } from '../../lib/cn'
import {
  MEDICINE_LIMITS,
  MEDICINE_SAVE_REMINDER,
  SCHEDULE_STORAGE_NOTICE,
} from '../../lib/medicines'
import type { MedicineScheduleRenderProps } from './MedicineEditor'

/** Weekday labels indexed by stored value, where Sunday is 0 and Saturday is 6. */
const WEEKDAY_LABELS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const

const TIME_CONTROL =
  'min-h-[52px] w-full min-w-0 rounded-2xl border bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60'

const BUTTON =
  'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-hairline bg-surface-container-lowest px-4 font-label-lg text-label-lg text-on-surface hover:bg-surface-container-high focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60'

const CHOICE =
  'h-5 w-5 shrink-0 accent-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

const ids = (...values: Array<string | false | null | undefined>): string | undefined =>
  values.filter((value): value is string => typeof value === 'string' && value !== '').join(' ')
    || undefined

/** Plain-language feedback about how the optional start and end dates bound the schedule. */
function scheduleBoundsFeedback(startDate: string, endDate: string): string {
  const start = parseLocalDate(startDate) ? startDate : ''
  const end = parseLocalDate(endDate) ? endDate : ''
  if (start && end) {
    return compareLocalDays(end, start) < 0
      ? `The end date ${end} is before the start date ${start}. Choose an end date on or after ${start}.`
      : `Stored routine times apply from ${start} through ${end}.`
  }
  if (start) return `Stored routine times apply from ${start} with no end date.`
  if (end) return `Stored routine times apply through ${end}.`
  return 'Stored routine times apply with no start or end date.'
}

/**
 * Schedule day/time controls for `MedicineEditor`'s `renderSchedule` prop. Values are stored
 * routine times only: Bloomly does not deliver alerts for them and does not suggest any time.
 */
export function MedicineScheduleFields({
  idPrefix,
  times,
  weekdays,
  setTimes,
  setWeekdays,
  startDate,
  endDate,
  timesError,
  weekdaysError,
  disabled,
}: MedicineScheduleRenderProps) {
  const noticeId = `${idPrefix}-notice`
  const timesHintId = `${idPrefix}-times-hint`
  const timesErrorId = `${idPrefix}-times-error`
  const daysHintId = `${idPrefix}-days-hint`
  const daysErrorId = `${idPrefix}-days-error`
  const boundsId = `${idPrefix}-bounds`
  const rows = times.length > 0 ? [...times] : ['']
  const atLimit = rows.length >= MEDICINE_LIMITS.times
  const selectedDays = weekdays !== undefined
  const inputs = useRef<Array<HTMLInputElement | null>>([])
  const focusIndex = useRef<number | null>(null)

  useEffect(() => {
    if (focusIndex.current === null) return
    inputs.current[Math.min(focusIndex.current, rows.length - 1)]?.focus()
    focusIndex.current = null
  }, [rows.length])

  const updateTime = (index: number, value: string) =>
    setTimes(rows.map((time, current) => (current === index ? value : time)))

  const addTime = () => {
    if (atLimit) return
    focusIndex.current = rows.length
    setTimes([...rows, ''])
  }

  const removeTime = (index: number) => {
    focusIndex.current = Math.max(0, index - 1)
    setTimes(rows.filter((_, current) => current !== index))
  }

  const toggleDay = (day: number, checked: boolean) => {
    const current = weekdays ?? []
    const next = checked ? [...current, day] : current.filter((value) => value !== day)
    setWeekdays([...new Set(next)].sort((left, right) => left - right))
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div id={noticeId} className="min-w-0 rounded-2xl bg-surface-container-low px-4 py-3">
        <p className="font-body-sm text-body-sm text-on-surface-variant">{SCHEDULE_STORAGE_NOTICE}</p>
        <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">{MEDICINE_SAVE_REMINDER}</p>
      </div>

      <fieldset className="min-w-0" aria-describedby={ids(timesHintId, timesError && timesErrorId)}>
        <legend className="mb-1.5 font-label-lg text-label-lg text-on-surface">
          Stored routine times
          <span className="ml-1 font-body-sm text-body-sm text-on-surface-variant">(required)</span>
        </legend>
        <p id={timesHintId} className="mb-2 font-body-sm text-body-sm text-on-surface-variant">
          {`Add 1 to ${MEDICINE_LIMITS.times} different times you already follow, as HH:mm.`}
        </p>
        <ol className="flex min-w-0 flex-col gap-2">
          {rows.map((time, index) => {
            const inputId = `${idPrefix}-time-${index}`
            return (
              <li key={index} className="flex min-w-0 items-end gap-2">
                <div className="min-w-0 flex-1">
                  <label htmlFor={inputId} className="mb-1 block font-body-sm text-body-sm text-on-surface">
                    {`Routine time ${index + 1}`}
                  </label>
                  <input
                    id={inputId}
                    ref={(node) => { inputs.current[index] = node }}
                    type="time"
                    required
                    disabled={disabled}
                    value={time}
                    aria-invalid={timesError ? true : undefined}
                    aria-describedby={ids(timesHintId, noticeId, timesError && timesErrorId)}
                    className={cn(TIME_CONTROL, timesError ? 'border-error' : 'border-hairline')}
                    onChange={(event) => updateTime(index, event.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className={BUTTON}
                  disabled={disabled || rows.length === 1}
                  aria-label={`Remove routine time ${index + 1}`}
                  onClick={() => removeTime(index)}
                >
                  Remove
                </button>
              </li>
            )
          })}
        </ol>
        {timesError && (
          <p id={timesErrorId} role="alert" className="mt-1 font-body-sm text-body-sm text-error">
            {timesError}
          </p>
        )}
        <button type="button" className={cn(BUTTON, 'mt-3')} disabled={disabled || atLimit} onClick={addTime}>
          Add routine time
        </button>
        {atLimit && (
          <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
            {`You have added the maximum of ${MEDICINE_LIMITS.times} routine times.`}
          </p>
        )}
      </fieldset>

      <fieldset className="min-w-0" aria-describedby={ids(daysHintId, weekdaysError && daysErrorId)}>
        <legend className="mb-1.5 font-label-lg text-label-lg text-on-surface">Days</legend>
        <p id={daysHintId} className="mb-2 font-body-sm text-body-sm text-on-surface-variant">
          Choose Every day, or pick the days you already follow.
        </p>
        <div className="flex min-w-0 flex-wrap gap-x-4">
          {([['every', 'Every day'], ['selected', 'Selected days']] as const).map(([value, label]) => (
            <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 font-body-lg text-body-lg text-on-surface">
              <input
                type="radio"
                name={`${idPrefix}-days-mode`}
                className={CHOICE}
                disabled={disabled}
                checked={value === 'selected' ? selectedDays : !selectedDays}
                aria-invalid={value === 'selected' && weekdaysError ? true : undefined}
                aria-describedby={ids(daysHintId, weekdaysError && daysErrorId)}
                onChange={() => setWeekdays(value === 'selected' ? [] : undefined)}
              />
              {label}
            </label>
          ))}
        </div>
        {selectedDays && (
          <div className="mt-2 grid min-w-0 grid-cols-2 gap-x-4 sm:grid-cols-4">
            {WEEKDAY_LABELS.map((label, day) => (
              <label key={label} className="flex min-h-11 cursor-pointer items-center gap-3 font-body-lg text-body-lg text-on-surface">
                <input
                  type="checkbox"
                  className={CHOICE}
                  disabled={disabled}
                  checked={weekdays.includes(day)}
                  aria-invalid={weekdaysError ? true : undefined}
                  aria-describedby={ids(weekdaysError && daysErrorId)}
                  onChange={(event) => toggleDay(day, event.target.checked)}
                />
                {label}
              </label>
            ))}
          </div>
        )}
        {weekdaysError && (
          <p id={daysErrorId} role="alert" className="mt-1 font-body-sm text-body-sm text-error">
            {weekdaysError}
          </p>
        )}
      </fieldset>

      <p id={boundsId} aria-live="polite" className="font-body-sm text-body-sm text-on-surface-variant">
        {scheduleBoundsFeedback(startDate, endDate)}
      </p>
    </div>
  )
}
