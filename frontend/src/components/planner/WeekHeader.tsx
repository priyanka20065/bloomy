import {
  PLANNER_NEXT_WEEK,
  PLANNER_PREV_WEEK,
  PLANNER_STORAGE_NOTE,
  PLANNER_THIS_WEEK,
  PLANNER_WEEK_PREFIX,
  plannerWeekLabel,
} from '../../lib/plannerCopy'
import { Icon, PillButton } from '../ui'

export interface WeekHeaderProps {
  /** The shown week's Monday (YYYY-MM-DD). */
  weekStart: string
  /** True when the shown week contains today; the This week control is then disabled. */
  isThisWeek: boolean
  onPrev: () => void
  onNext: () => void
  onThisWeek: () => void
}

/** Week range label (announced politely on change) with Previous, This week, and Next controls (Requirement 10.3). */
export function WeekHeader({ weekStart, isThisWeek, onPrev, onNext, onThisWeek }: WeekHeaderProps) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p aria-live="polite" className="break-words font-headline-md text-headline-md text-on-surface">
        <span className="sr-only">{PLANNER_WEEK_PREFIX} </span>
        {plannerWeekLabel(weekStart)}
      </p>
      <div className="flex min-w-0 flex-wrap gap-2">
        <PillButton variant="secondary" icon="chevron_left" onClick={onPrev} className="min-h-11 min-w-11">
          {PLANNER_PREV_WEEK}
        </PillButton>
        <PillButton variant="ghost" icon="today" onClick={onThisWeek} disabled={isThisWeek} className="min-h-11 min-w-11">
          {PLANNER_THIS_WEEK}
        </PillButton>
        <PillButton variant="secondary" onClick={onNext} className="min-h-11 min-w-11">
          {PLANNER_NEXT_WEEK}
          <Icon name="chevron_right" className="text-[17px]" />
        </PillButton>
      </div>
      <p className="break-words font-body-sm text-body-sm text-on-surface-variant">{PLANNER_STORAGE_NOTE}</p>
    </div>
  )
}
