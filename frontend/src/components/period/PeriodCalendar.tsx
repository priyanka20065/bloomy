import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { cn } from '../../lib/cn'
import { addDays, parseISO, toISO } from '../../lib/dates'
import { KIND_LABEL, KIND_ORDER, primaryKind, type CalendarModel, type DayKind } from '../../lib/period'
import { Icon } from '../ui/Icon'

/** Pastel fill per kind. Tokens only; each kind also has a text label in the day's aria-label and in the legend. */
export const KIND_CLASS: Record<Exclude<DayKind, 'symptom'>, string> = {
  period: 'bg-primary-container text-on-primary-container font-bold',
  predictedPeriod: 'bg-primary-fixed/50 text-on-surface border border-dashed border-primary',
  ovulation: 'bg-secondary-fixed text-on-secondary-fixed ring-2 ring-secondary font-bold',
  fertile: 'bg-secondary-container/50 text-on-surface',
  pms: 'bg-tertiary-fixed/70 text-on-surface',
}
const DOT_CLASS: Record<DayKind, string> = {
  period: 'bg-primary-container ring-1 ring-primary/30',
  predictedPeriod: 'border border-dashed border-primary bg-primary-fixed/50',
  ovulation: 'bg-secondary-fixed ring-2 ring-secondary',
  fertile: 'bg-secondary-container/60',
  pms: 'bg-tertiary-fixed',
  symptom: 'bg-tertiary',
}

const fullDate = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
const monthKey = (d: Date) => d.getFullYear() * 12 + d.getMonth()

/** Weekday names starting on Sunday, localised. */
const WEEKDAYS = Array.from({ length: 7 }, (_, i) => new Date(2023, 0, 1 + i))

interface Props {
  model: CalendarModel
  today: string
  selected: string | null
  onSelect: (iso: string) => void
  className?: string
}

/**
 * Month grid. Arrow keys move by day / week, Home and End jump to the start and end of the week, PageUp and PageDown change
 * month. Only one day is in the tab order (roving tabindex). Selecting a day is a normal button press (Enter or Space).
 */
export function PeriodCalendar({ model, today, selected, onSelect, className }: Props) {
  const todayDate = parseISO(today)
  const [focusISO, setFocusISO] = useState(selected ?? today)
  const focusDate = parseISO(focusISO)
  const gridRef = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(false)

  const first = new Date(focusDate.getFullYear(), focusDate.getMonth(), 1)
  const weeks = useMemo(() => {
    const start = addDays(first, -first.getDay())
    const rows: Date[][] = []
    for (let w = 0; w < 6; w++) {
      const row = Array.from({ length: 7 }, (_, i) => addDays(start, w * 7 + i))
      if (w >= 4 && monthKey(row[0]) !== monthKey(first)) break
      rows.push(row)
    }
    return rows
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first.getFullYear(), first.getMonth()])

  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    gridRef.current?.querySelector<HTMLButtonElement>(`button[data-date="${focusISO}"]`)?.focus()
  }, [focusISO])

  const go = (d: Date, focus = false) => {
    moveFocus.current = focus
    setFocusISO(toISO(d))
  }
  const shiftMonth = (n: number, focus = false) => {
    const target = new Date(focusDate.getFullYear(), focusDate.getMonth() + n, 1)
    const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
    go(new Date(target.getFullYear(), target.getMonth(), Math.min(focusDate.getDate(), last)), focus)
  }

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
    if (e.key in step) {
      e.preventDefault()
      go(addDays(focusDate, step[e.key]), true)
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      go(addDays(focusDate, e.key === 'Home' ? -focusDate.getDay() : 6 - focusDate.getDay()), true)
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault()
      shiftMonth(e.key === 'PageUp' ? -1 : 1, true)
    }
  }

  const title = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  return (
    <div className={cn('flex flex-col gap-space-sm', className)}>
      <div className="flex items-center justify-between">
        <button
          type="button"
          aria-label="Previous month"
          onClick={() => shiftMonth(-1)}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-container-low text-on-surface hover:bg-primary-fixed motion-reduce:transition-none"
        >
          <Icon name="chevron_left" />
        </button>
        <div className="flex items-center gap-2">
          <h3 id="period-cal-title" aria-live="polite" className="font-title-md text-title-md text-on-surface">
            {title}
          </h3>
          {monthKey(first) !== monthKey(todayDate) && (
            <button type="button" onClick={() => go(todayDate)} className="rounded-full bg-blush px-3 py-1 font-label-sm text-label-sm font-bold text-primary hover:bg-primary-fixed">
              Today
            </button>
          )}
        </div>
        <button
          type="button"
          aria-label="Next month"
          onClick={() => shiftMonth(1)}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-container-low text-on-surface hover:bg-primary-fixed motion-reduce:transition-none"
        >
          <Icon name="chevron_right" />
        </button>
      </div>

      <div ref={gridRef} role="grid" aria-labelledby="period-cal-title" aria-readonly="true" onKeyDown={onKey} className="flex flex-col gap-1">
        <div role="row" className="grid grid-cols-7 gap-1">
          {WEEKDAYS.map((d) => (
            <div key={d.getDay()} role="columnheader" aria-label={d.toLocaleDateString(undefined, { weekday: 'long' })} className="py-1 text-center font-label-sm text-label-sm uppercase text-secondary">
              {d.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 2)}
            </div>
          ))}
        </div>
        {weeks.map((row) => (
          <div role="row" key={toISO(row[0])} className="grid grid-cols-7 gap-1">
            {row.map((d) => {
              const iso = toISO(d)
              const inMonth = monthKey(d) === monthKey(first)
              const kinds = model.kinds(iso)
              const main = primaryKind(kinds)
              const isToday = iso === today
              const isSel = iso === selected
              const labels = kinds.map((k) => KIND_LABEL[k])
              return (
                <div role="gridcell" key={iso} aria-selected={isSel} className="flex justify-center">
                  <button
                    type="button"
                    data-date={iso}
                    data-kind={main ?? 'none'}
                    data-symptom={kinds.includes('symptom') ? 'true' : undefined}
                    tabIndex={iso === focusISO ? 0 : -1}
                    aria-label={`${fullDate(d)}${isToday ? ', today' : ''}${labels.length ? `. ${labels.join(', ')}` : ''}`}
                    aria-current={isToday ? 'date' : undefined}
                    aria-pressed={isSel}
                    onClick={() => {
                      setFocusISO(iso)
                      onSelect(iso)
                    }}
                    className={cn(
                      'relative flex h-11 w-full max-w-[52px] flex-col items-center justify-center rounded-2xl font-label-lg text-label-lg transition-colors motion-reduce:transition-none',
                      'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                      main ? KIND_CLASS[main] : 'bg-surface-container-lowest text-on-surface hover:bg-surface-container-low',
                      !inMonth && 'opacity-40',
                      isToday && 'shadow-[inset_0_0_0_2px_theme(colors.primary)]',
                      isSel && 'outline outline-2 outline-offset-1 outline-on-surface',
                    )}
                  >
                    <span>{d.getDate()}</span>
                    {kinds.includes('symptom') && <span aria-hidden="true" className={cn('absolute bottom-1 h-1.5 w-1.5 rounded-full', DOT_CLASS.symptom)} />}
                  </button>
                </div>
              )
            })}
          </div>
        ))}
      </div>

      <ul aria-label="Calendar legend" className="grid grid-cols-2 gap-x-3 gap-y-1.5 pt-1 font-label-sm text-label-sm text-on-surface-variant sm:grid-cols-3">
        {KIND_ORDER.map((k) => (
          <li key={k} className="flex items-center gap-1.5">
            <span aria-hidden="true" className={cn('h-3 w-3 shrink-0 rounded-full', DOT_CLASS[k])} />
            <span>{KIND_LABEL[k]}</span>
          </li>
        ))}
      </ul>
      <p className="font-label-sm text-label-sm text-on-surface-variant/80">
        Predicted period, ovulation, fertile window and PMS days are estimates from your history, not guarantees.
      </p>
    </div>
  )
}
