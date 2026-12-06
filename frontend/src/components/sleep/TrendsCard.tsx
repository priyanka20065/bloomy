import { useState } from 'react'
import { cn } from '../../lib/cn'
import { durationLabel, sleepInsights, summarise, type SleepEntry } from '../../lib/sleep'
import { Card } from '../ui/Card'
import { SectionHeader } from '../ui/SectionHeader'

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-surface-container-low p-3">
      <dt className="font-label-sm text-label-sm text-on-surface-variant">{label}</dt>
      <dd className="m-0 mt-0.5 font-headline-sm text-headline-sm text-on-surface">{value}</dd>
    </div>
  )
}

export function TrendsCard({ entries, today, goalMin }: { entries: readonly SleepEntry[]; today: string; goalMin: number }) {
  const [days, setDays] = useState<7 | 30>(7)
  const s = summarise(entries, today, days, goalMin)
  const insights = sleepInsights(entries, today, goalMin)
  return (
    <Card className="!rounded-xl !p-space-lg">
      <SectionHeader
        icon="insights"
        accent="lavender"
        title="Trends"
        right={
          <div role="radiogroup" aria-label="Trend period" className="flex gap-1">
            {([7, 30] as const).map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={days === d}
                onClick={() => setDays(d)}
                className={cn('h-9 rounded-full border px-3 font-label-md text-label-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary', days === d ? 'border-midnight bg-midnight text-on-midnight' : 'border-hairline bg-surface-container-lowest text-on-surface-variant')}
              >
                {d} days
              </button>
            ))}
          </div>
        }
      />
      {s.nights === 0 ? (
        <p className="font-body-md text-body-md text-on-surface-variant">No nights logged in the last {days} days yet.</p>
      ) : (
        <dl className="m-0 grid grid-cols-2 gap-2">
          <Stat label="Average sleep" value={s.avgDurationMin === null ? '–' : durationLabel(s.avgDurationMin)} />
          <Stat label="Average quality" value={s.avgQuality === null ? '–' : `${s.avgQuality.toFixed(1)} / 5`} />
          <Stat label="Bedtime consistency" value={s.bedtimeSpreadMin === null ? 'Needs 2 nights' : `±${Math.round(s.bedtimeSpreadMin)} min`} />
          <Stat label="Goal met" value={`${s.goalMetNights} of ${s.nights} nights`} />
        </dl>
      )}
      <div className="mt-space-md">
        {insights.length ? (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {insights.map((i) => (
              <li key={i.id} className="rounded-2xl bg-secondary-fixed/40 px-3 py-2 font-body-md text-body-md text-on-surface">
                {i.text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="font-body-md text-body-md text-on-surface-variant">Log a few more nights to see patterns.</p>
        )}
      </div>
      <p className="mt-space-sm font-body-sm text-body-sm text-on-surface-variant">These are gentle notes about your own habits, not medical advice.</p>
    </Card>
  )
}
