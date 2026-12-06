import type { PlannerDay } from '../../lib/hooks/usePlanner'
import { DaySection, type DaySectionProps } from './DaySection'

export interface WeekGridProps extends Omit<DaySectionProps, 'day'> {
  /** The seven days of the shown Planner_Week, Monday first. */
  days: readonly PlannerDay[]
}

/**
 * The Planner_Week as stacked day sections on narrow screens and seven columns on wide screens
 * (Requirements 10.1, 15.4). Every cell is `min-w-0`, so long text wraps instead of scrolling the page.
 */
export function WeekGrid({ days, ...handlers }: WeekGridProps) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-7">
      {days.map((day) => (
        <DaySection key={day.date} day={day} {...handlers} />
      ))}
    </div>
  )
}
