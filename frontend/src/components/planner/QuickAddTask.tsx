import { PLANNER_ADD_TASK, plannerAddTaskLabel } from '../../lib/plannerCopy'
import { DayAddForm } from './DayAddForm'

/** The Tasks contract title limit (`buildTask`). */
const TASK_TITLE_MAX = 200

export interface QuickAddTaskProps {
  /** The day the new task is due (YYYY-MM-DD). */
  date: string
  pending?: boolean
  /** Creates a real `task` due on `date`; resolve to the task (or true) to clear the field. */
  onAdd: (date: string, title: string) => Promise<unknown> | unknown
}

/** Quick-add of a real task for one planner day (Requirement 10.6); the title is trimmed before `onAdd`. */
export function QuickAddTask({ date, pending, onAdd }: QuickAddTaskProps) {
  return (
    <DayAddForm
      label={plannerAddTaskLabel(date)}
      buttonLabel={PLANNER_ADD_TASK}
      maxLength={TASK_TITLE_MAX}
      pending={pending}
      onAdd={(title) => onAdd(date, title)}
    />
  )
}
