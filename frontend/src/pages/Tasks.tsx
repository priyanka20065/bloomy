/** Tasks at /life/tasks: quick add, views, filters, grouped list with undo, and a full editor. */
import { useCallback, useEffect, useState } from 'react'
import { QuickAdd } from '../components/tasks/QuickAdd'
import { TaskEditor } from '../components/tasks/TaskEditor'
import { TaskRow } from '../components/tasks/TaskRow'
import { Card, EmptyState, ErrorState, PillButton, Skeleton } from '../components/ui'
import { todayISO } from '../lib/dates'
import { useTasks } from '../lib/hooks/useTasks'
import { CATEGORY_INFO, TASK_CATEGORIES, dueLabel, filterTasks, groupTasks, type Task, type TaskCategory, type TaskData, type TaskFilter } from '../lib/tasks'
import { cn } from '../lib/cn'

type View = NonNullable<TaskFilter['view']>
const VIEWS: { id: View; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'all', label: 'All' },
  { id: 'someday', label: 'No date' },
  { id: 'done', label: 'Done' },
]
const EMPTY: Record<View, string> = {
  today: 'Nothing due today. Enjoy the space.',
  upcoming: 'Nothing planned ahead yet.',
  all: 'No open tasks. Add one above when you are ready.',
  someday: 'No someday tasks.',
  done: 'Nothing finished yet. You will get there.',
}
type Editing = { task: Task | null; title: string } | null
interface UndoBar {
  message: string
  undo: () => Promise<Task | null>
}

export function Tasks() {
  const t = useTasks()
  const { add, update, remove, toggle } = t
  const [today] = useState(todayISO)
  const [view, setView] = useState<View>('today')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<TaskCategory | ''>('')
  const [low, setLow] = useState(false)
  const [editing, setEditing] = useState<Editing>(null)
  const [bar, setBar] = useState<UndoBar | null>(null)
  const [leaving, setLeaving] = useState<string | null>(null)

  useEffect(() => {
    if (!bar) return
    const id = setTimeout(() => setBar(null), 6000)
    return () => clearTimeout(id)
  }, [bar])

  const onToggle = useCallback(
    async (task: Task) => {
      setBar(null)
      if (task.done !== true) setLeaving(task.id)
      const res = await toggle(task)
      setLeaving(null)
      if (!res) return
      const repeats = task.repeat && task.repeat !== 'none'
      const message =
        task.done === true
          ? `Back on your list: ${task.title}`
          : repeats
            ? `Moved to ${dueLabel(res.task, todayISO()) ?? 'its next date'}`
            : `Done: ${task.title}`
      setBar({ message, undo: res.undo })
    },
    [toggle],
  )

  const close = useCallback(() => setEditing(null), [])
  const save = async (data: Partial<TaskData>, due: string | null): Promise<boolean> => {
    const task = editing?.task
    const saved = task ? await update(task, data, due) : await add(data, due)
    return saved !== null
  }

  const filtered = filterTasks(t.tasks, { view, query, category: category || null, energy: low ? 'low' : null }, today)
  const groups = groupTasks(filtered, today)
  const filtering = query.trim() !== '' || category !== '' || low
  const parts = [
    t.counts.dueToday && `${t.counts.dueToday} due today`,
    t.counts.overdue && `${t.counts.overdue} overdue`,
    t.counts.doneToday && `${t.counts.doneToday} done today`,
  ].filter(Boolean)
  const summary = t.counts.open === 0 ? 'All clear. Enjoy the space.' : parts.length ? parts.join(' · ') : `${t.counts.open} open`

  return (
    <>
      <div className="min-w-0">
        <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Tasks</h2>
        <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">Small steps, one at a time.</p>
      </div>
      {t.error ? (
        <ErrorState message="We could not load your tasks." onRetry={() => void t.reload()} />
      ) : t.loading ? (
        <Card role="status" aria-label="Loading your tasks" className="flex flex-col gap-3">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          <p role="status" className="font-label-lg text-label-lg text-secondary">
            {summary}
          </p>
          <QuickAdd
            onAdd={async (title, due) => (await add({ title }, due)) !== null}
            onMore={(title) => setEditing({ task: null, title })}
          />
          <div role="tablist" aria-label="Task views" className="flex gap-2 overflow-x-auto pb-1">
            {VIEWS.map((v) => (
              <button
                key={v.id}
                type="button"
                role="tab"
                id={`tasks-tab-${v.id}`}
                aria-selected={view === v.id}
                aria-controls="tasks-panel"
                onClick={() => setView(v.id)}
                className={cn(
                  'h-9 flex-shrink-0 rounded-full px-4 font-label-md text-label-md',
                  view === v.id ? 'bg-primary-container font-bold text-on-primary-container' : 'border border-hairline bg-surface-container-lowest text-on-surface-variant',
                )}
              >
                {v.label}
              </button>
            ))}
          </div>
          <div id="tasks-panel" role="tabpanel" aria-labelledby={`tasks-tab-${view}`} className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end gap-3">
              <label className="min-w-[10rem] flex-1">
                <span className="mb-1 block font-label-md text-label-md text-on-surface">Search tasks</span>
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="h-11 w-full rounded-2xl border border-hairline bg-surface-container-lowest px-4 font-body-md text-body-md focus:border-primary-container focus:shadow-ring focus:outline-none"
                />
              </label>
              <label>
                <span className="mb-1 block font-label-md text-label-md text-on-surface">Category</span>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as TaskCategory | '')}
                  className="h-11 rounded-2xl border border-hairline bg-surface-container-lowest px-3 font-body-md text-body-md"
                >
                  <option value="">All categories</option>
                  {TASK_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_INFO[c].label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                aria-pressed={low}
                onClick={() => setLow((v) => !v)}
                className={cn(
                  'h-11 rounded-full px-4 font-label-md text-label-md',
                  low ? 'bg-sage font-bold text-on-surface' : 'border border-hairline bg-surface-container-lowest text-on-surface-variant',
                )}
              >
                Low energy
              </button>
            </div>
            {bar && (
              <div role="status" className="flex items-center justify-between gap-3 rounded-2xl bg-sage px-4 py-2.5 font-label-lg text-label-lg text-on-surface">
                <span className="min-w-0 break-words">{bar.message}</span>
                <PillButton
                  variant="compactWhite"
                  onClick={() => {
                    const undo = bar.undo
                    setBar(null)
                    void undo()
                  }}
                >
                  Undo
                </PillButton>
              </div>
            )}
            {groups.length === 0 ? (
              <EmptyState title={filtering ? 'No tasks match your search.' : EMPTY[view]} />
            ) : (
              groups.map((g) => (
                <section key={g.key} aria-labelledby={`tasks-group-${g.key}`}>
                  <h3 id={`tasks-group-${g.key}`} className="mb-2 font-headline-sm text-headline-sm text-on-surface">
                    {g.label}
                  </h3>
                  <ul className="flex flex-col gap-2">
                    {g.tasks.map((task) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        today={today}
                        leaving={leaving === task.id}
                        onToggle={(x) => void onToggle(x)}
                        onEdit={(x) => setEditing({ task: x, title: x.title })}
                      />
                    ))}
                  </ul>
                </section>
              ))
            )}
          </div>
        </div>
      )}
      {editing && (
        <TaskEditor
          task={editing.task}
          initialTitle={editing.title}
          onSave={save}
          onClose={close}
          onDelete={
            editing.task
              ? async () => {
                  await remove(editing.task!)
                  close()
                }
              : undefined
          }
        />
      )}
    </>
  )
}
