import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { cn } from '../../lib/cn'
import { addDays, parseISO, toISO } from '../../lib/dates'
import type { JournalEntry } from '../../lib/journal'
import { dominantByDay, groupByDate, moodDef, MOODS, sortEntries, type MoodEntry } from '../../lib/mood'
import { journalPreview } from '../../lib/journal'
import { Card, Icon, PillButton, SectionHeader } from '../ui'
import { longDate } from './JournalPanel'
import { MoodEntryView, WaitingMoodEntry } from './MoodEntries'

const monthKey = (d: Date) => d.getFullYear() * 12 + d.getMonth()
const WEEKDAYS = Array.from({ length: 7 }, (_, i) => new Date(2023, 0, 1 + i))

interface Props {
  entries: MoodEntry[]
  journal: JournalEntry[]
  today: string
  onOpenJournal: (iso: string) => void
  /** Mood logs waiting on this device. Shown only in the chosen day's details with the Waiting_Marker; they never colour the grid. */
  waiting?: readonly MoodEntry[]
}

/**
 * Month grid coloured by each day's most frequent mood (ties: the latest). Arrow keys move by day / week, Home / End jump to
 * the week's start / end, PageUp / PageDown change month. One day is in the tab order. Choosing a day shows its moods and journal.
 */
export function MoodCalendar({ entries, journal, today, onOpenJournal, waiting }: Props) {
  const [focusISO, setFocusISO] = useState(today)
  const [selected, setSelected] = useState<string | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(false)
  const focusDate = parseISO(focusISO)
  const first = new Date(focusDate.getFullYear(), focusDate.getMonth(), 1)
  const dominant = useMemo(() => dominantByDay(entries), [entries])
  const journalDays = useMemo(() => groupByDate(journal), [journal])
  const byDay = useMemo(() => groupByDate(sortEntries(entries)), [entries])
  const waitingByDay = useMemo(() => groupByDate(sortEntries(waiting ?? [])), [waiting])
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
  const dayMoods = selected ? byDay.get(selected) ?? [] : []
  const dayJournal = selected ? journalDays.get(selected) ?? [] : []
  const dayWaiting = selected ? waitingByDay.get(selected) ?? [] : []
  const navBtn = 'flex h-10 w-10 items-center justify-center rounded-full bg-surface-container-low text-on-surface hover:bg-primary-fixed motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary'
  return (
    <Card aria-label="Mood calendar">
      <SectionHeader icon="calendar_month" title="Mood calendar" accent="peach" />
      <div className="flex flex-col gap-space-sm">
        <div className="flex items-center justify-between">
          <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)} className={navBtn}>
            <Icon name="chevron_left" />
          </button>
          <h3 id="mood-cal-title" aria-live="polite" className="font-title-md text-title-md text-on-surface">
            {title}
          </h3>
          <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)} className={navBtn}>
            <Icon name="chevron_right" />
          </button>
        </div>
        <div ref={gridRef} role="grid" aria-labelledby="mood-cal-title" aria-readonly="true" onKeyDown={onKey} className="flex flex-col gap-1">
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
                const dom = dominant.get(iso)
                const def = moodDef(dom)
                const isToday = iso === today
                const isSel = iso === selected
                const hasJournal = journalDays.has(iso)
                return (
                  <div role="gridcell" key={iso} aria-selected={isSel} className="flex min-w-0 justify-center">
                    <button
                      type="button"
                      data-date={iso}
                      data-mood={dom ?? 'none'}
                      tabIndex={iso === focusISO ? 0 : -1}
                      aria-label={`${d.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}${isToday ? ', today' : ''}${def ? `. Mostly ${def.label}` : '. No mood logged'}${hasJournal ? '. Has a journal entry' : ''}`}
                      aria-current={isToday ? 'date' : undefined}
                      aria-pressed={isSel}
                      onClick={() => {
                        setFocusISO(iso)
                        setSelected(iso)
                      }}
                      className={cn(
                        'relative flex h-12 w-full max-w-[52px] flex-col items-center justify-center rounded-2xl font-label-md text-label-md text-on-surface transition-colors motion-reduce:transition-none',
                        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                        def ? def.color : 'bg-surface-container-lowest hover:bg-surface-container-low',
                        !inMonth && 'opacity-40',
                        isToday && 'shadow-[inset_0_0_0_2px_theme(colors.primary)]',
                        isSel && 'outline outline-2 outline-offset-1 outline-on-surface',
                      )}
                    >
                      <span className="leading-none">{d.getDate()}</span>
                      <span aria-hidden="true" className="h-4 text-[13px] leading-4">
                        {def?.emoji}
                      </span>
                      {hasJournal && <span aria-hidden="true" className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary" />}
                    </button>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
        <ul aria-label="Mood legend" className="grid grid-cols-3 gap-x-2 gap-y-1.5 font-label-sm text-label-sm text-on-surface-variant">
          {MOODS.map((m) => (
            <li key={m.id} className="flex min-w-0 items-center gap-1.5">
              <span aria-hidden="true" className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-hairline text-[11px]', m.color)}>
                {m.emoji}
              </span>
              <span className="truncate">{m.label}</span>
            </li>
          ))}
        </ul>
        <div aria-live="polite">
          {selected && (
            <section aria-label={`Details for ${longDate(selected)}`} className="mt-1 flex flex-col gap-3 rounded-2xl bg-surface-container-low p-3">
              <h4 className="font-title-md text-title-md text-on-surface">{longDate(selected)}</h4>
              {dayMoods.length === 0 && dayJournal.length === 0 && dayWaiting.length === 0 && (
                <p className="font-body-md text-body-md text-on-surface-variant">Nothing logged on this day.</p>
              )}
              {dayMoods.map((e) => (
                <MoodEntryView key={e.id} entry={e} />
              ))}
              {dayWaiting.map((e) => (
                <div key={e.id} data-testid="waiting-entry" className="min-w-0">
                  <WaitingMoodEntry entry={e} />
                </div>
              ))}
              {dayJournal.map((j) => (
                <div key={j.id} className="min-w-0">
                  <p className="font-label-lg text-label-lg text-on-surface">
                    {j.kind === 'gratitude' ? 'Gratitude' : 'Journal'}
                    {j.title ? `: ${j.title}` : ''}
                  </p>
                  <p className="break-words font-body-md text-body-md text-on-surface-variant">{journalPreview(j, 240)}</p>
                </div>
              ))}
              {selected <= today && (
                <PillButton variant="micro" className="self-start" onClick={() => onOpenJournal(selected)}>
                  Open in journal
                </PillButton>
              )}
            </section>
          )}
        </div>
      </div>
    </Card>
  )
}
