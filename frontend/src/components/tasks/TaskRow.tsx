import { CATEGORY_INFO, REPEAT_LABEL, dueLabel, isOverdue, subtaskProgress, type Task } from '../../lib/tasks'
import { cn } from '../../lib/cn'
import { Icon } from '../ui'

interface Props {
  task: Task
  today: string
  leaving: boolean
  onToggle: (task: Task) => void
  onEdit: (task: Task) => void
  /** Label for a task the partner added. Defaults to 'Added by your partner'. */
  addedByLabel?: string
  /** Hides the edit button (partner view: tasks the partner did not add are read-only). */
  readOnly?: boolean
}

/** One task: round check button, title and a few quiet details. Overdue is a soft peach tag, never red. */
export function TaskRow({ task, today, leaving, onToggle, onEdit, addedByLabel, readOnly = false }: Props) {
  const done = task.done === true
  const due = dueLabel(task, today)
  const sub = subtaskProgress(task)
  const repeats = task.repeat && task.repeat !== 'none'
  const cat = task.category ? CATEGORY_INFO[task.category] : null
  return (
    <li
      className={cn(
        'flex items-start gap-3 rounded-2xl bg-surface-container-lowest px-3 py-3 shadow-glow-sm motion-safe:transition-all motion-safe:duration-300',
        leaving && 'opacity-0 motion-safe:translate-x-2',
      )}
    >
      <button
        type="button"
        aria-label={done ? `Mark ${task.title} not done` : `Complete ${task.title}`}
        onClick={() => onToggle(task)}
        disabled={readOnly}
        className={cn(
          'mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full border-2 motion-safe:transition-colors',
          done ? 'border-primary bg-primary text-on-primary' : 'border-primary-container bg-surface-container-lowest hover:bg-blush',
        )}
      >
        {done && <Icon name="check" className="text-[18px]" />}
      </button>
      <div className="min-w-0 flex-1">
        <p className={cn('break-words font-body-lg text-body-lg text-on-surface', done && 'text-on-surface-variant line-through')}>{task.title}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-label-md text-label-md text-on-surface-variant">
          {due && (
            <span className={cn(isOverdue(task, today) && 'rounded-full bg-peach px-2 py-0.5 text-on-surface')}>{due}</span>
          )}
          {(task.priority === 'high' || task.priority === 'medium') && (
            <span className="inline-flex items-center gap-0.5">
              <Icon name={task.priority === 'high' ? 'keyboard_double_arrow_up' : 'keyboard_arrow_up'} className="text-[16px]" />
              <span className="sr-only">{task.priority === 'high' ? 'High priority' : 'Medium priority'}</span>
            </span>
          )}
          {cat && (
            <span className="inline-flex items-center">
              <Icon name={cat.icon} className="text-[16px]" />
              <span className="sr-only">{cat.label}</span>
            </span>
          )}
          {repeats && (
            <span className="inline-flex items-center gap-1">
              <Icon name="repeat" className="text-[16px]" />
              {REPEAT_LABEL[task.repeat!]}
            </span>
          )}
          {repeats && task.lastDoneOn === today && <span className="rounded-full bg-sage px-2 py-0.5 text-on-surface">Done today</span>}
          {task.addedBy === 'partner' && <span className="rounded-full bg-blush px-2 py-0.5 text-on-surface">{addedByLabel ?? 'Added by your partner'}</span>}
          {sub.total > 0 && (
            <span className="inline-flex items-center gap-1">
              <Icon name="checklist" className="text-[16px]" />
              <span aria-label={`${sub.done} of ${sub.total} steps done`}>
                {sub.done}/{sub.total}
              </span>
            </span>
          )}
          {task.notes && (
            <span className="inline-flex items-center">
              <Icon name="notes" className="text-[16px]" />
              <span className="sr-only">Has notes</span>
            </span>
          )}
        </div>
      </div>
      {!readOnly && (
        <button
          type="button"
          aria-label={`Edit ${task.title}`}
          onClick={() => onEdit(task)}
          className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-secondary hover:bg-blush"
        >
          <Icon name="edit" className="text-[20px]" />
        </button>
      )}
    </li>
  )
}
