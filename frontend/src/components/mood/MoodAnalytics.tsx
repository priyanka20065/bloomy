import { useMemo, useState } from 'react'
import { cn } from '../../lib/cn'
import { PHASE_LABEL } from '../../lib/cycle'
import { addDays, parseISO, toISO } from '../../lib/dates'
import {
  dominantByDay, inRange, distribution, intensityTrend, tagFrequency, tagLabel, moodByPhase, phaseOnDate, moodVsSleep, moodInsights, moodDef,
  MIN_MOOD_DAYS, MOODS, type MoodEntry,
} from '../../lib/mood'
import { windowDays } from '../../lib/wellness'
import { Chart } from '../wellness/Chart'
import { Card, Chip, EmptyState, SectionHeader } from '../ui'

export interface CycleBasis {
  lastPeriodStart: string
  cycleLength: number
  periodLength: number
}
interface Props {
  entries: MoodEntry[]
  today: string
  /** The person's own cycle settings, or null when she has not entered any. */
  cycle: CycleBasis | null
  /** Sleep duration in hours keyed by wake date. Empty when there is no sleep data. */
  sleepHours: ReadonlyMap<string, number>
}

const feel = (v: number) => (v > 0.33 ? 'mostly positive' : v < -0.33 ? 'mostly lower' : 'mixed')

function Sub({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className="font-title-md text-title-md text-on-surface">{title}</h3>
      {children}
    </div>
  )
}

/** Week / Month analytics. Everything is computed from the person's own entries. */
export function MoodAnalytics({ entries, today, cycle, sleepHours }: Props) {
  const [span, setSpan] = useState<7 | 30>(7)
  const days = useMemo(() => windowDays(today, span), [today, span])
  const win = useMemo(() => inRange(entries, days[0], days[days.length - 1]), [entries, days])
  const dom = useMemo(() => dominantByDay(win), [win])
  const counts = distribution(win)
  const total = win.length
  const trend = intensityTrend(win, days)
  const tags = tagFrequency(win, 5)
  const insights = useMemo(() => moodInsights({ entries, today, days: span, sleepHours: sleepHours.size ? sleepHours : undefined }), [entries, today, span, sleepHours])
  const phases = useMemo(() => {
    if (!cycle) return []
    const base = parseISO(cycle.lastPeriodStart)
    const starts = Array.from({ length: 30 }, (_, i) => toISO(addDays(base, (i - 24) * cycle.cycleLength)))
    return moodByPhase(win, (d) => phaseOnDate(d, starts, cycle.cycleLength, cycle.periodLength))
  }, [cycle, win])
  const sleep = useMemo(() => (sleepHours.size ? moodVsSleep(dom, sleepHours) : null), [dom, sleepHours])
  const enough = dom.size >= MIN_MOOD_DAYS
  const points = trend.map((p) => ({ label: span === 7 ? parseISO(p.date).toLocaleDateString(undefined, { weekday: 'short' }) : String(parseISO(p.date).getDate()), value: p.value }))
  return (
    <Card aria-label="Mood analytics">
      <SectionHeader
        icon="insights"
        title="Your patterns"
        accent="mist"
        right={
          <div role="group" aria-label="Time range" className="flex gap-1.5">
            <Chip selected={span === 7} onClick={() => setSpan(7)}>
              Week
            </Chip>
            <Chip selected={span === 30} onClick={() => setSpan(30)}>
              Month
            </Chip>
          </div>
        }
      />
      {total === 0 ? (
        <EmptyState title="Nothing to chart yet" description={`No moods logged in the last ${span} days. Log a few more days to see patterns.`} />
      ) : (
        <div className="flex flex-col gap-space-md">
          <Sub title="Mood mix">
            <ul aria-label="Mood distribution" className="flex flex-col gap-1.5">
              {MOODS.filter((m) => counts[m.id] > 0).map((m) => (
                <li key={m.id} className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-2 font-label-md text-label-md text-on-surface">
                  <span className="truncate">
                    <span aria-hidden="true">{m.emoji} </span>
                    {m.label}
                  </span>
                  <span aria-hidden="true" className="h-3 overflow-hidden rounded-full bg-surface-container">
                    <span className={cn('block h-full rounded-full border border-hairline', m.color)} style={{ width: `${Math.round((counts[m.id] / total) * 100)}%` }} />
                  </span>
                  <span>
                    {counts[m.id]} ({Math.round((counts[m.id] / total) * 100)}%)
                  </span>
                </li>
              ))}
            </ul>
          </Sub>
          <Sub title="Average intensity">
            <Chart title={`Average intensity over the last ${span} days`} kind="line" max={5} points={points} />
          </Sub>
          {tags.length > 0 && (
            <Sub title="Top tags">
              <ul aria-label="Top tags" className="flex flex-wrap gap-2">
                {tags.map((t) => (
                  <li key={t.tag} className="rounded-full bg-lavender px-3 py-1 font-label-md text-label-md text-on-surface">
                    {tagLabel(t.tag)} · {t.count}
                  </li>
                ))}
              </ul>
            </Sub>
          )}
          {phases.length > 0 && (
            <Sub title="Mood by cycle phase">
              <ul className="flex flex-col gap-1.5 font-body-md text-body-md text-on-surface-variant">
                {phases.map((p) => (
                  <li key={p.phase}>
                    <span className="font-bold text-on-surface">{PHASE_LABEL[p.phase]}</span>: mostly {moodDef(p.dominant ?? undefined)?.label.toLowerCase() ?? 'mixed'} ({p.days} {p.days === 1 ? 'day' : 'days'})
                  </li>
                ))}
              </ul>
            </Sub>
          )}
          {sleep && (
            <Sub title="Mood and sleep">
              {sleep.shortAvg !== null && sleep.enoughAvg !== null ? (
                <p className="font-body-md text-body-md text-on-surface-variant">
                  On days after under 7 hours of sleep ({sleep.shortDays} days) your mood was {feel(sleep.shortAvg)}. After 7 hours or more ({sleep.enoughDays} days) it was {feel(sleep.enoughAvg)}.
                </p>
              ) : (
                <p className="font-body-md text-body-md text-on-surface-variant">Log a few more days of mood and sleep to compare them.</p>
              )}
            </Sub>
          )}
          <Sub title="Notes">
            {insights.length > 0 ? (
              <ul className="flex list-disc flex-col gap-1 pl-5 font-body-md text-body-md text-on-surface-variant">
                {insights.map((i) => (
                  <li key={i.id}>{i.text}</li>
                ))}
              </ul>
            ) : (
              <p className="font-body-md text-body-md text-on-surface-variant">{enough ? 'No clear patterns yet.' : 'Log a few more days to see patterns.'}</p>
            )}
          </Sub>
        </div>
      )}
    </Card>
  )
}
