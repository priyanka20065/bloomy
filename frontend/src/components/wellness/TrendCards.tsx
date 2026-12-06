import { useState } from 'react'
import { parseISO } from '../../lib/dates'
import { HUB_METRICS, METRIC_INFO, monthlyTrend, type Hub, type Metric, type PeriodStats, type WeeklySummary, type WellnessEntry } from '../../lib/wellness'
import { Card } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { EmptyState } from '../ui/States'
import { SectionHeader } from '../ui/SectionHeader'
import { Chart } from './Chart'

const short = (iso: string) => parseISO(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

export function fmtAvg(m: Metric, v: number | null): string {
  if (v === null) return '-'
  const info = METRIC_INFO[m]
  const n = info.integer && info.max >= 1000 ? Math.round(v).toLocaleString() : (Math.round(v * 10) / 10).toString()
  return info.unit && info.unit !== 'steps' ? `${n} ${info.unit}` : n
}

function change(cur: number | null, prev: number | null): string {
  if (cur === null || prev === null) return 'no comparison yet'
  const d = Math.round((cur - prev) * 10) / 10
  if (d === 0) return 'same as last week'
  return `${d > 0 ? 'up' : 'down'} ${Math.abs(d).toLocaleString()} from last week`
}

export function WeeklyCard({ hub, weekly }: { hub: Hub; weekly: WeeklySummary }) {
  const { current, previous } = weekly
  const rows = HUB_METRICS[hub].filter((m) => current.stats[m].count > 0 || previous.stats[m].count > 0)
  const days = (p: PeriodStats) => `${p.loggedDays} of 7 days`
  return (
    <Card className="!rounded-xl !p-space-lg" aria-label="Weekly summary">
      <SectionHeader icon="date_range" accent="peach" title="This week" right={<span className="font-label-sm text-label-sm text-secondary">Checked in {days(current)}</span>} />
      {rows.length === 0 ? (
        <EmptyState bunny={false} title="No entries this week" description="Your weekly averages show up here after a few check-ins." />
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((m) => {
            const c = current.stats[m]
            const p = previous.stats[m]
            return (
              <li key={m} className="flex items-center justify-between gap-3 rounded-2xl bg-surface-container-low px-3 py-2">
                <div className="min-w-0">
                  <span className="block font-body-md text-body-md text-on-surface">{METRIC_INFO[m].label}</span>
                  <span className="block font-label-sm text-label-sm text-secondary">
                    {change(c.avg, p.avg)} · {c.count} {c.count === 1 ? 'day' : 'days'}
                  </span>
                </div>
                <span className="shrink-0 font-title-md text-title-md font-bold text-on-surface" aria-label={`${METRIC_INFO[m].label} average ${fmtAvg(m, c.avg)}`}>
                  {fmtAvg(m, c.avg)}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      <p className="mt-2 font-label-sm text-label-sm text-secondary">Averages use only the days you logged. Last week: checked in {days(previous)}.</p>
    </Card>
  )
}

export function MonthlyTrendCard({ hub, entries, today }: { hub: Hub; entries: WellnessEntry[]; today: string }) {
  const metrics = HUB_METRICS[hub]
  const [metric, setMetric] = useState<Metric>(metrics[0])
  const info = METRIC_INFO[metric]
  const trend = monthlyTrend(entries, metric, today, 5)
  const has = trend.some((t) => t.avg !== null)
  return (
    <Card className="!rounded-xl !p-space-lg" aria-label="Monthly trends">
      <SectionHeader icon="show_chart" accent="plum" title="Monthly trend" right={<span className="font-label-sm text-label-sm text-secondary">Weekly averages, last 5 weeks</span>} />
      <div role="group" aria-label="Trend metric" className="mb-3 flex flex-wrap gap-1.5">
        {metrics.map((m) => (
          <Chip key={m} accent="plum" selected={m === metric} onClick={() => setMetric(m)}>
            {METRIC_INFO[m].label}
          </Chip>
        ))}
      </div>
      {has ? (
        <Chart title={`${info.label} weekly average`} unit={info.unit} points={trend.map((t) => ({ label: `Week to ${short(t.end)}`, value: t.avg }))} max={info.max <= 5 ? info.max : undefined} />
      ) : (
        <p className="rounded-2xl bg-surface-container-low p-3 font-body-md text-body-md text-on-surface-variant">No {info.label.toLowerCase()} entries in the last 5 weeks yet.</p>
      )}
    </Card>
  )
}
