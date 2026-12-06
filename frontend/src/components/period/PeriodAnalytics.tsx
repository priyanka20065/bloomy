import { cn } from '../../lib/cn'
import { parseISO } from '../../lib/dates'
import {
  NORMAL_CYCLE_MAX,
  NORMAL_CYCLE_MIN,
  compareMonths,
  fmtMonth,
  insights,
  periodLengthOf,
  type Analytics,
  type CycleLogEntry,
  type MonthSummary,
} from '../../lib/period'
import { Card } from '../ui/Card'
import { EmptyState } from '../ui/States'
import { Icon } from '../ui/Icon'
import { SectionHeader } from '../ui/SectionHeader'

const short = (iso: string) => parseISO(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
const shortNoYear = (iso: string) => parseISO(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

function Stat({ label, value, unit, tone }: { label: string; value: string; unit?: string; tone: string }) {
  return (
    <div className="flex flex-col items-center rounded-2xl bg-surface-container-low p-3 text-center">
      <span className={cn('font-display-lg-mobile text-display-lg-mobile', tone)}>
        {value}
        {unit && <span className="ml-0.5 font-title-md text-title-md">{unit}</span>}
      </span>
      <span className="mt-0.5 font-label-sm text-label-sm uppercase text-secondary">{label}</span>
    </div>
  )
}

const delta = (cur: number | null, prev: number | null, unit: string) => {
  if (cur === null || prev === null) return '–'
  const d = cur - prev
  return d === 0 ? `same (${cur} ${unit})` : `${cur} ${unit} (${d > 0 ? '+' : ''}${d})`
}

function MonthRow({ label, cur, prev, unit }: { label: string; cur: number | null; prev: number | null; unit: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl bg-surface-container-low px-3 py-2">
      <span className="font-body-md text-body-md text-on-surface">{label}</span>
      <span className="font-label-lg text-label-lg font-bold text-on-surface">{delta(cur, prev, unit)}</span>
    </div>
  )
}

function MonthCompare({ months }: { months: MonthSummary[] }) {
  const cmp = compareMonths(months)
  if (!cmp) return <p className="font-body-md text-body-md text-on-surface-variant">Log two months in a row to compare them here.</p>
  const { current, previous } = cmp
  return (
    <div className="flex flex-col gap-2">
      <p className="font-body-sm text-body-sm text-on-surface-variant">
        {fmtMonth(current.month)} compared with {fmtMonth(previous.month)}
      </p>
      <MonthRow label="Period days" cur={current.periodDays} prev={previous.periodDays} unit="days" />
      <MonthRow label="Cycle length" cur={current.cycleLength} prev={previous.cycleLength} unit="days" />
      <MonthRow label="Days with symptoms" cur={current.symptomDays} prev={previous.symptomDays} unit="days" />
    </div>
  )
}

interface Props {
  analytics: Analytics
  logs: CycleLogEntry[]
  today: string
  useLoggedAverage: boolean
  onToggleAverage: (on: boolean) => void
  onRemove: (id: string) => void
  recordIdByStart: (start: string) => string | undefined
  busy: boolean
}

/** Averages, per-cycle bars, previous periods, month comparison, irregularity and insights. All from logged data. */
export function PeriodAnalytics({ analytics: a, logs, today, useLoggedAverage, onToggleAverage, onRemove, recordIdByStart, busy }: Props) {
  if (a.periodCount === 0) {
    return (
      <Card>
        <SectionHeader icon="analytics" accent="plum" title="Cycle analytics" />
        <EmptyState bunny={false} title="No history yet" description="Log your period start and your averages, cycle history and insights will appear here." />
      </Card>
    )
  }
  const tips = insights(a, logs, today)
  const maxLen = Math.max(NORMAL_CYCLE_MAX, ...a.cycles.map((c) => c.length))
  const bars = a.cycles.slice(-12)
  return (
    <div className="flex flex-col gap-space-lg">
      <Card className="flex flex-col gap-space-md !rounded-xl !p-space-lg">
        <SectionHeader icon="analytics" accent="plum" title="Cycle analytics" className="!mb-0" right={<span className="font-label-sm text-label-sm text-on-surface-variant">From your logs</span>} />
        <div className="grid grid-cols-3 gap-2">
          <Stat label="Avg cycle" value={a.avgCycle === null ? '–' : String(a.avgCycle)} unit={a.avgCycle === null ? undefined : 'd'} tone="text-primary" />
          <Stat label="Avg period" value={a.avgPeriod === null ? '–' : String(a.avgPeriod)} unit={a.avgPeriod === null ? undefined : 'd'} tone="text-secondary" />
          <Stat label="Periods logged" value={String(a.periodCount)} tone="text-tertiary" />
        </div>
        <label className="flex items-center justify-between gap-3 rounded-2xl bg-surface-container-low p-3">
          <span className="font-body-md text-body-md text-on-surface">Use my logged average for predictions</span>
          <input
            type="checkbox"
            role="switch"
            aria-label="Use my logged average"
            checked={useLoggedAverage}
            onChange={(e) => onToggleAverage(e.target.checked)}
            className="h-6 w-6 accent-primary"
          />
        </label>
      </Card>

      <Card className="flex flex-col gap-space-sm !rounded-xl !p-space-lg">
        <SectionHeader icon="bar_chart" accent="rose" title="Cycle history" className="!mb-0" />
        {bars.length === 0 ? (
          <p className="font-body-md text-body-md text-on-surface-variant">Log at least two period starts to see how long each cycle lasted.</p>
        ) : (
          <ul aria-label="Cycle lengths" className="flex flex-col gap-2">
            {bars.map((c) => {
              const outside = c.length < NORMAL_CYCLE_MIN || c.length > NORMAL_CYCLE_MAX
              return (
                <li key={c.start} className="grid grid-cols-[88px_1fr_auto] items-center gap-2 font-label-md text-label-md">
                  <span className="text-on-surface-variant">{shortNoYear(c.start)}</span>
                  <span className="h-3 overflow-hidden rounded-full bg-surface-container-high" aria-hidden="true">
                    <span data-testid="cycle-bar" className={cn('block h-full rounded-full', outside ? 'bg-peach' : 'bg-primary-container')} style={{ width: `${Math.round((c.length / maxLen) * 100)}%` }} />
                  </span>
                  <span className="min-w-[56px] text-right font-bold text-on-surface">{c.length} days</span>
                </li>
              )
            })}
          </ul>
        )}
        <p className="font-label-sm text-label-sm text-on-surface-variant">Cycles of {NORMAL_CYCLE_MIN} to {NORMAL_CYCLE_MAX} days are the commonly quoted range. Longer bars in a warm tone fall outside it.</p>
      </Card>

      <Card className="flex flex-col gap-space-sm !rounded-xl !p-space-lg">
        <SectionHeader icon="trending_up" accent="sage" title="Regularity" className="!mb-0" />
        {a.cycles.length < 2 ? (
          <p className="font-body-md text-body-md text-on-surface-variant">Regularity needs at least three logged period starts.</p>
        ) : (
          <>
            <p className="font-body-md text-body-md text-on-surface">
              Your cycles varied by <strong>{a.irregularity.variation} days</strong> ({a.minCycle} to {a.maxCycle}).
            </p>
            <p role="status" className={cn('rounded-2xl p-3 font-body-md text-body-md', a.irregularity.irregular ? 'bg-peach/60 text-on-surface' : 'bg-tertiary-fixed/50 text-on-surface')}>
              {a.irregularity.irregular ? 'Your recent cycles vary more than usual. ' + a.irregularity.reasons.join(' ') : 'Your recent cycles look fairly steady.'}
            </p>
          </>
        )}
      </Card>

      <Card className="flex flex-col gap-space-sm !rounded-xl !p-space-lg">
        <SectionHeader icon="calendar_view_month" accent="peach" title="Month to month" className="!mb-0" />
        <MonthCompare months={a.months} />
      </Card>

      <Card className="flex flex-col gap-space-sm !rounded-xl !p-space-lg">
        <SectionHeader icon="history" accent="lavender" title="Previous periods" className="!mb-0" />
        <ul aria-label="Previous periods" className="flex flex-col gap-2">
          {a.previousPeriods.slice(0, 12).map((p) => {
            const len = periodLengthOf(p)
            const id = recordIdByStart(p.start)
            return (
              <li key={p.start} className="flex items-center justify-between gap-2 rounded-2xl bg-surface-container-low px-3 py-2">
                <span className="font-body-md text-body-md text-on-surface">
                  {short(p.start)}
                  {p.end ? ` to ${short(p.end)}` : ' (end not logged)'}
                  {len !== null && <span className="ml-1 text-on-surface-variant">· {len} {len === 1 ? 'day' : 'days'}</span>}
                </span>
                {id && (
                  <button type="button" disabled={busy} aria-label={`Remove period starting ${short(p.start)}`} onClick={() => onRemove(id)} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-secondary hover:bg-primary-fixed">
                    <Icon name="delete" className="text-[18px]" />
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      </Card>

      <Card className="flex flex-col gap-space-sm !rounded-xl !p-space-lg">
        <SectionHeader icon="lightbulb" accent="rose" title="Insights" className="!mb-0" />
        {tips.length === 0 ? (
          <p className="font-body-md text-body-md text-on-surface-variant">Insights appear once there is enough logged history. Nothing here is made up.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {tips.map((t) => (
              <li key={t} className="flex items-start gap-2 font-body-md text-body-md text-on-surface">
                <Icon name="auto_awesome" className="mt-0.5 shrink-0 text-[16px] text-primary" />
                <span>{t}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="font-label-sm text-label-sm text-on-surface-variant">These are patterns in what you logged, not a diagnosis or medical advice.</p>
      </Card>
    </div>
  )
}
