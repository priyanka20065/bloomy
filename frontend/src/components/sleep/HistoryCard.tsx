import { windowDays } from '../../lib/wellness'
import { durationLabel, type SleepEntry } from '../../lib/sleep'
import { cn } from '../../lib/cn'
import { Card } from '../ui/Card'
import { EmptyState } from '../ui/States'
import { Icon } from '../ui/Icon'
import { PillButton } from '../ui/PillButton'
import { SectionHeader } from '../ui/SectionHeader'
import { dayLabel } from './SleepHero'

const W = 300
const H = 130
const PAD = 16

/** Bars of hours slept per day with a dashed goal line and quality dots. Numbers also live in the label and a hidden table. */
export function SleepChart({ entries, today, goalMin, days = 14 }: { entries: readonly SleepEntry[]; today: string; goalMin: number; days?: number }) {
  const list = windowDays(today, days)
  const by = new Map(entries.map((e) => [e.date, e]))
  const top = Math.max(goalMin, ...entries.filter((e) => list.includes(e.date)).map((e) => e.durationMin)) * 1.1
  const step = (W - 2 * PAD) / list.length
  const x = (i: number) => PAD + step * i + step / 2
  const y = (min: number) => H - PAD - (min / top) * (H - 2 * PAD)
  const summary = list.map((d) => { const e = by.get(d); return `${dayLabel(d)}: ${e ? `${durationLabel(e.durationMin)}${e.quality ? `, quality ${e.quality} of 5` : ''}` : 'no data'}` }).join('; ')
  return (
    <figure className="m-0 flex flex-col gap-1" aria-label={`Sleep duration, last ${days} nights, goal ${durationLabel(goalMin)}. ${summary}`}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-36 w-full" aria-hidden="true" focusable="false">
        <line x1={PAD} x2={W - PAD} y1={H - PAD} y2={H - PAD} className="stroke-hairline" strokeWidth="1" />
        {list.map((d, i) => {
          const e = by.get(d)
          if (!e) return <circle key={d} cx={x(i)} cy={H - PAD - 2} r="2" className="fill-surface-container-highest" />
          return <rect key={d} x={x(i) - step * 0.3} width={step * 0.6} y={y(e.durationMin)} height={Math.max(2, H - PAD - y(e.durationMin))} rx="3" className={e.durationMin >= goalMin ? 'fill-midnight-accent' : 'fill-primary-container'} />
        })}
        <line x1={PAD} x2={W - PAD} y1={y(goalMin)} y2={y(goalMin)} className="stroke-midnight-container" strokeWidth="1.5" strokeDasharray="4 3" />
        {list.map((d, i) => { const e = by.get(d); return e?.quality ? <circle key={d} cx={x(i)} cy={y(e.durationMin) - 6} r={1 + e.quality * 0.7} className="fill-midnight-container" /> : null })}
      </svg>
      <div className="flex justify-between px-1 font-label-sm text-label-sm text-secondary" aria-hidden="true">
        <span>{dayLabel(list[0])}</span>
        <span>Dashed line: goal. Dot size: quality</span>
        <span>{dayLabel(list[list.length - 1])}</span>
      </div>
      <table className="sr-only">
        <caption>Sleep duration and quality</caption>
        <thead>
          <tr>
            <th scope="col">Morning</th>
            <th scope="col">Time asleep</th>
            <th scope="col">Quality</th>
          </tr>
        </thead>
        <tbody>
          {list.map((d) => { const e = by.get(d); return (
            <tr key={d}>
              <th scope="row">{dayLabel(d)}</th>
              <td>{e ? durationLabel(e.durationMin) : 'no data'}</td>
              <td>{e?.quality ?? 'no data'}</td>
            </tr>
          ) })}
        </tbody>
      </table>
    </figure>
  )
}

export function HistoryCard({ entries, today, goalMin, onEdit }: { entries: readonly SleepEntry[]; today: string; goalMin: number; onEdit: (e: SleepEntry) => void }) {
  const recent = [...entries].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 14)
  return (
    <Card className="!rounded-xl !p-space-lg">
      <SectionHeader icon="history" accent="lavender" title="Recent nights" />
      {recent.length === 0 ? (
        <EmptyState title="No nights yet" description="Your nights will show up here once you log one." />
      ) : (
        <div className="flex flex-col gap-space-md">
          <SleepChart entries={entries} today={today} goalMin={goalMin} />
          <ul className="m-0 flex list-none flex-col divide-y divide-hairline p-0" aria-label="Logged nights">
            {recent.map((e) => {
              const met = e.durationMin >= goalMin
              return (
                <li key={e.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="font-label-lg text-label-lg text-on-surface">{dayLabel(e.date)}</p>
                    <p className="font-body-sm text-body-sm text-on-surface-variant">
                      {durationLabel(e.durationMin)}
                      {e.quality ? ` · quality ${e.quality}/5` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-1 font-label-sm text-label-sm', met ? 'bg-tertiary-container/50 text-on-tertiary-container' : 'bg-surface-container-high text-on-surface-variant')}>
                      <Icon name={met ? 'check_circle' : 'remove'} className="text-[14px]" />
                      {met ? 'Goal met' : 'Under goal'}
                    </span>
                    <PillButton variant="compactWhite" icon="edit" aria-label={`Edit night of ${dayLabel(e.date)}`} onClick={() => onEdit(e)}>
                      Edit
                    </PillButton>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </Card>
  )
}
