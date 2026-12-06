import { addDays, friendlyDate, parseISO, toISO } from '../../lib/dates'
import { STAGE_LABEL, WEEKDAYS, countOn, isDueOn, startDay, targetOf, type GrowthStage, type Habit, type HabitLog } from '../../lib/habits'
import type { HabitStats } from '../../lib/hooks/useHabits'
import { Card } from '../ui/Card'
import { PillButton } from '../ui/PillButton'
import { Plant, plantLabel } from './Plant'

const STAGE_STARTS = [1, 3, 7, 14]
const DAYS_SHOWN = 35

export function progressText(total: number, stage: GrowthStage): string {
  if (stage >= 4) return 'Fully grown'
  const left = STAGE_STARTS[stage] - total
  return `${left} more ${left === 1 ? 'watering' : 'waterings'} to ${STAGE_LABEL[(stage + 1) as GrowthStage]}`
}

type DayState = 'done' | 'partial' | 'missed' | 'not due' | 'before you started'
function dayState(habit: Habit, logs: readonly HabitLog[], date: string): { state: DayState; count: number } {
  const start = startDay(habit)
  const count = countOn(logs, habit.id, date)
  if (start && date < start) return { state: 'before you started', count }
  if (!isDueOn(habit, date)) return { state: 'not due', count }
  if (count >= targetOf(habit)) return { state: 'done', count }
  return { state: count > 0 ? 'partial' : 'missed', count }
}

const CELL: Record<DayState, string> = {
  done: 'bg-primary-container text-on-primary-container',
  partial: 'bg-blush text-on-surface',
  missed: 'border border-hairline bg-surface-container-lowest text-on-surface-variant',
  'not due': 'bg-surface-container-low text-on-surface-variant/50',
  'before you started': 'bg-transparent text-on-surface-variant/30',
}

interface Props {
  habit: Habit
  stats: HabitStats
  logs: readonly HabitLog[]
  today: string
  onSetCount: (habit: Habit, date: string, count: number) => void
  onEdit: () => void
  onArchive: () => void
  onClose: () => void
}

export function HabitDetail({ habit, stats, logs, today, onSetCount, onEdit, onArchive, onClose }: Props) {
  const target = targetOf(habit)
  const first = addDays(parseISO(today), -(DAYS_SHOWN - 1))
  const dates = Array.from({ length: DAYS_SHOWN }, (_, i) => toISO(addDays(first, i)))
  const headers = Array.from({ length: 7 }, (_, i) => WEEKDAYS[(first.getDay() + i) % 7])
  const toggle = (date: string, count: number) => onSetCount(habit, date, count >= target ? 0 : target)
  const stat = (label: string, value: string) => (
    <div className="rounded-2xl bg-surface-container-low p-3">
      <dt className="font-label-sm text-label-sm text-on-surface-variant">{label}</dt>
      <dd className="m-0 font-headline-sm text-headline-sm text-on-surface">{value}</dd>
    </div>
  )
  return (
    <Card aria-label={`${habit.name} details`} className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-col items-center text-center">
        <Plant kind={habit.plant} stage={stats.stage} thirsty={stats.thirsty} size={140} title={plantLabel(habit.plant, stats.stage, stats.thirsty)} />
        <h3 className="mt-1 font-headline-md text-headline-md text-on-surface">{habit.name}</h3>
        {habit.why && <p className="font-body-md text-body-md text-on-surface-variant">{habit.why}</p>}
        <p className="mt-1 font-label-lg text-label-lg text-secondary">
          {STAGE_LABEL[stats.stage]} · {progressText(stats.total, stats.stage)}
        </p>
      </div>
      <dl className="m-0 grid grid-cols-2 gap-2">
        {stat('Current streak', `${stats.current} ${stats.current === 1 ? 'day' : 'days'}`)}
        {stat('Best streak', `${stats.best} ${stats.best === 1 ? 'day' : 'days'}`)}
        {stat('Last 30 days', stats.rate30 === null ? 'Not enough days yet' : `${Math.round(stats.rate30 * 100)}%`)}
        {stat('Total waterings', String(stats.total))}
      </dl>
      <div>
        <div aria-hidden="true" className="mb-1 grid grid-cols-7 gap-1 text-center font-label-sm text-label-sm text-on-surface-variant">
          {headers.map((w) => (
            <span key={w.day}>{w.short}</span>
          ))}
        </div>
        <div role="group" aria-label="Last 5 weeks" className="grid grid-cols-7 gap-1">
          {dates.map((d) => {
            const { state, count } = dayState(habit, logs, d)
            const label = `${friendlyDate(d, today)}: ${state === 'partial' ? `${count} of ${target}` : state === 'missed' && d === today ? 'not done yet' : state}`
            const canTap = (state === 'done' || state === 'partial' || state === 'missed')
            return (
              <button
                key={d}
                type="button"
                aria-label={label}
                disabled={!canTap}
                onClick={() => toggle(d, count)}
                className={`flex aspect-square min-h-[36px] items-center justify-center rounded-xl text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${CELL[state]} ${d === today ? 'ring-2 ring-primary' : ''}`}
              >
                <span aria-hidden="true">{parseISO(d).getDate()}</span>
              </button>
            )
          })}
        </div>
        <p className="mt-2 font-body-sm text-body-sm text-on-surface-variant">Forgot a day? Tap it to water it.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <PillButton variant="secondary" icon="edit" onClick={onEdit}>
          Edit
        </PillButton>
        <PillButton variant="secondary" icon="inventory_2" onClick={onArchive}>
          Archive
        </PillButton>
        <PillButton variant="ghost" onClick={onClose}>
          Close
        </PillButton>
      </div>
    </Card>
  )
}
