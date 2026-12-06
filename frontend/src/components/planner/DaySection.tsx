import { useId, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { BlockPatch, PlannerDay } from '../../lib/hooks/usePlanner'
import {
  PLANNER_DONE,
  PLANNER_EMPTY_DAY,
  PLANNER_TODAY,
  PLANNER_TYPE,
  PLANNER_UNTITLED_NOTE,
  plannerDayLabel,
} from '../../lib/plannerCopy'
import { cn } from '../../lib/cn'
import { Icon } from '../ui'
import { AddBlockForm, BlockEditor } from './BlockEditor'
import { QuickAddTask } from './QuickAddTask'

/** Owning feature routes for Planner_References (Requirement 9.9). Plain paths: no ids or titles in the URL. */
export const PLANNER_REF_ROUTES = Object.freeze({
  task: '/life/tasks',
  appointment: '/life/appointments',
  habit: '/life/habit-garden',
  note: '/life/notes',
})

type Result = Promise<boolean> | boolean

export interface DaySectionProps {
  day: PlannerDay
  pending?: boolean
  onToggleBlock: (index: number) => Result
  onUpdateBlock: (index: number, patch: BlockPatch) => Result
  onRemoveBlock: (index: number) => Result
  /** When given, the day shows an Add plan field. */
  onAddBlock?: (date: string, text: string) => Result
  /** When given, the day shows an Add task field that creates a real task due that day. */
  onQuickAddTask?: (date: string, title: string) => Promise<unknown> | unknown
}

function RefLink({ to, type, icon, children, done }: { to: string; type: string; icon: string; children: ReactNode; done?: boolean }) {
  return (
    <li className="min-w-0">
      <Link
        to={to}
        className="flex min-h-11 min-w-0 items-start gap-2 rounded-2xl bg-surface-container-lowest px-3 py-2 shadow-glow-sm hover:bg-blush"
      >
        <Icon name={icon} className="mt-0.5 flex-shrink-0 text-[18px] text-secondary" />
        <span className="flex min-w-0 flex-col">
          <span className="font-label-md text-label-md text-on-surface-variant">{type}</span>
          <span className={cn('break-words font-body-md text-body-md text-on-surface', done && 'line-through')}>{children}</span>
          {done && <span className="font-label-md text-label-md text-on-surface-variant">{PLANNER_DONE}</span>}
        </span>
      </Link>
    </li>
  )
}

const noteTitle = (data: unknown): string => {
  const t = data && typeof data === 'object' ? (data as Record<string, unknown>).title : undefined
  return typeof t === 'string' && t.trim() ? t.trim() : PLANNER_UNTITLED_NOTE
}

/**
 * One Local_Day of the Planner_Week: heading (with a Today marker and aria-current="date"), the day's tasks,
 * appointments, due habits, and dated notes as links to their owning routes, its planner blocks, the add fields,
 * and a gentle empty state when nothing is planned (Requirements 10.1, 10.8, 10.9).
 */
export function DaySection({ day, pending = false, onToggleBlock, onUpdateBlock, onRemoveBlock, onAddBlock, onQuickAddTask }: DaySectionProps) {
  const id = useId()
  const label = plannerDayLabel(day.date)
  const refCount = day.tasks.length + day.appointments.length + day.habits.length + day.notes.length
  const empty = refCount === 0 && day.blocks.length === 0
  return (
    <section
      aria-labelledby={`${id}-day`}
      aria-current={day.isToday ? 'date' : undefined}
      className={cn(
        'flex min-w-0 flex-col gap-3 rounded-3xl p-4',
        day.isToday ? 'bg-blush shadow-glow ring-2 ring-primary-container' : 'bg-surface-container-low',
      )}
    >
      <h3 id={`${id}-day`} className="flex min-w-0 flex-wrap items-center gap-2 break-words font-headline-sm text-headline-sm text-on-surface">
        <span className="min-w-0 break-words">{label}</span>
        {day.isToday && (
          <span className="rounded-full bg-primary px-2.5 py-0.5 font-label-md text-label-md text-on-primary">{PLANNER_TODAY}</span>
        )}
      </h3>

      {refCount > 0 && (
        <ul className="flex min-w-0 flex-col gap-2">
          {day.appointments.map((a) => (
            <RefLink key={`a-${a.id}`} to={PLANNER_REF_ROUTES.appointment} type={PLANNER_TYPE.appointment} icon="event_available" done={a.done === true}>
              {a.time ? `${a.time} ` : ''}
              {a.doctor || a.reason || PLANNER_TYPE.appointment}
            </RefLink>
          ))}
          {day.tasks.map((t) => (
            <RefLink key={`t-${t.id}`} to={PLANNER_REF_ROUTES.task} type={PLANNER_TYPE.task} icon="checklist_rtl" done={t.done === true}>
              {t.title}
            </RefLink>
          ))}
          {day.habits.map((h) => (
            <RefLink key={`h-${h.id}`} to={PLANNER_REF_ROUTES.habit} type={PLANNER_TYPE.habit} icon="local_florist">
              {h.name}
            </RefLink>
          ))}
          {day.notes.map((n) => (
            <RefLink key={`n-${n.id}`} to={PLANNER_REF_ROUTES.note} type={PLANNER_TYPE.note} icon="sticky_note_2">
              {noteTitle(n.data)}
            </RefLink>
          ))}
        </ul>
      )}

      {day.blocks.length > 0 && (
        <ul aria-label={`${PLANNER_TYPE.block}s`} className="flex min-w-0 flex-col gap-2">
          {day.blocks.map((b) => (
            <BlockEditor
              key={`b-${b.index}-${b.text}`}
              block={b}
              pending={pending}
              onToggle={onToggleBlock}
              onUpdate={onUpdateBlock}
              onRemove={onRemoveBlock}
            />
          ))}
        </ul>
      )}

      {empty && <p className="break-words font-body-md text-body-md text-on-surface-variant">{PLANNER_EMPTY_DAY}</p>}

      {(onAddBlock || onQuickAddTask) && (
        <div className="flex min-w-0 flex-col gap-3 border-t border-hairline pt-3">
          {onAddBlock && <AddBlockForm date={day.date} pending={pending} onAdd={onAddBlock} />}
          {onQuickAddTask && <QuickAddTask date={day.date} pending={pending} onAdd={onQuickAddTask} />}
        </div>
      )}
    </section>
  )
}
