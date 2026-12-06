import { PLANTS, scheduleLabel, targetOf, type Habit } from '../../lib/habits'
import type { HabitStats } from '../../lib/hooks/useHabits'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import { SectionHeader } from '../ui/SectionHeader'
import { Plant } from './Plant'

interface Props {
  habits: readonly Habit[]
  statsOf: (h: Habit) => HabitStats
  onWater: (h: Habit, stats: HabitStats) => void
  onStep: (h: Habit, delta: 1 | -1) => void
}

const STEP = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-blush text-on-surface hover:bg-primary-fixed disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary'

function Row({ habit, stats, onWater, onStep, due }: { habit: Habit; stats: HabitStats; onWater: Props['onWater']; onStep: Props['onStep']; due: boolean }) {
  const target = targetOf(habit)
  const plantName = (PLANTS.find((p) => p.id === habit.plant)?.label ?? 'plant').toLowerCase()
  return (
    <li className="flex items-center gap-3 rounded-2xl bg-surface-container-low p-2 pr-3">
      <Plant kind={habit.plant} stage={stats.stage} thirsty={stats.thirsty} size={40} animate={false} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-label-lg text-label-lg text-on-surface">{habit.name}</p>
        <p className="font-body-sm text-body-sm text-on-surface-variant">
          {scheduleLabel(habit)}
          {stats.current > 0 && ` · ${stats.current}-day streak`}
        </p>
        {due && stats.thirsty && <p className="font-body-sm text-body-sm text-secondary">Your {plantName} could use some water.</p>}
      </div>
      {due &&
        (target === 1 ? (
          <button
            type="button"
            aria-label={`Water ${habit.name}`}
            aria-pressed={stats.doneToday}
            onClick={() => onWater(habit, stats)}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${stats.doneToday ? 'bg-primary-container text-on-primary-container' : 'border border-hairline bg-surface-container-lowest text-on-surface-variant'}`}
          >
            <Icon name={stats.doneToday ? 'check' : 'water_drop'} filled={stats.doneToday} className="text-[22px]" />
          </button>
        ) : (
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" aria-label={`Remove one from ${habit.name}`} disabled={stats.countToday <= 0} onClick={() => onStep(habit, -1)} className={STEP}>
              <Icon name="remove" className="text-[20px]" />
            </button>
            <span className="min-w-[4.5rem] text-center font-label-md text-label-md text-on-surface">
              {stats.countToday} of {target} {habit.unit ?? 'times'}
            </span>
            <button type="button" aria-label={`Add one to ${habit.name}`} disabled={stats.countToday >= target} onClick={() => onStep(habit, 1)} className={STEP}>
              <Icon name="add" className="text-[20px]" />
            </button>
          </div>
        ))}
    </li>
  )
}

export function TodayHabits({ habits, statsOf, onWater, onStep }: Props) {
  const rows = habits.map((h) => ({ h, s: statsOf(h) }))
  const due = rows.filter((r) => r.s.dueToday)
  const resting = rows.filter((r) => !r.s.dueToday)
  return (
    <Card aria-label="Today">
      <SectionHeader icon="water_drop" title="Today" accent="mist" />
      {due.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {due.map(({ h, s }) => (
            <Row key={h.id} habit={h} stats={s} onWater={onWater} onStep={onStep} due />
          ))}
        </ul>
      )}
      {resting.length > 0 && (
        <details className={due.length > 0 ? 'mt-3' : ''}>
          <summary className="cursor-pointer font-label-lg text-label-lg text-secondary">Resting today ({resting.length})</summary>
          <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
            {resting.map(({ h, s }) => (
              <Row key={h.id} habit={h} stats={s} onWater={onWater} onStep={onStep} due={false} />
            ))}
          </ul>
        </details>
      )}
    </Card>
  )
}
