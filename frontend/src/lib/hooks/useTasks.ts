import { useCallback, useMemo } from 'react'
import { useToast } from '../../components/ui/Toast'
import { useBunnyBus } from '../bunny/reactionBus'
import { todayISO } from '../dates'
import type { RecordView } from '../records'
import { buildTask, completeTask, reopenTask, taskData, todayCounts, type Task, type TaskData } from '../tasks'
import { useRecordSet } from './useRecordSet'

const CHEERS = ['Nice one!', 'One less thing!', 'Well done!', 'You did it!']
const toTask = (r: RecordView<TaskData>): Task => ({ ...r.data, id: r.id, date: r.date, createdAt: r.createdAt, updatedAt: r.updatedAt })
const dueNow = (t: Task, today: string) => t.done !== true && !!t.date && t.date <= today

/** All tasks (no date range, so tasks without a due date are included) with add, update, remove, toggle. Writes never throw. */
export function useTasks() {
  const bus = useBunnyBus()
  const toast = useToast()
  const set = useRecordSet<TaskData>('task')
  const { create, update: put, remove: del, reload, items } = set
  const tasks = useMemo(() => items.map(toTask), [items])
  const counts = useMemo(() => todayCounts(tasks, todayISO()), [tasks])

  const add = useCallback(
    async (input: Partial<TaskData>, due: string | null): Promise<Task | null> => {
      const built = buildTask(input, due)
      if ('error' in built) {
        toast.show(built.error, 'error')
        return null
      }
      const saved = await create(built.date, built.data)
      return saved ? toTask(saved) : null
    },
    [create, toast],
  )

  const update = useCallback(
    async (task: Task, patch: Partial<TaskData>, due?: string | null): Promise<Task | null> => {
      const built = buildTask({ ...taskData(task), ...patch }, due === undefined ? task.date : due)
      if ('error' in built) {
        toast.show(built.error, 'error')
        return null
      }
      const saved = await put(task.id, built.date, built.data)
      return saved ? toTask(saved) : null
    },
    [put, toast],
  )

  const remove = useCallback((task: Task) => del(task.id), [del])

  const toggle = useCallback(
    async (task: Task): Promise<{ task: Task; undo: () => Promise<Task | null> } | null> => {
      const today = todayISO()
      const completing = task.done !== true
      const next = completing ? completeTask(task, today) : reopenTask(task)
      const dueBefore = tasks.filter((t) => dueNow(t, today)).length
      const saved = await put(task.id, next.date, next.data)
      if (!saved) return null
      if (completing) {
        const dueAfter = tasks.filter((t) => t.id !== task.id && dueNow(t, today)).length + (dueNow(toTask(saved), today) ? 1 : 0)
        if (dueBefore > 0 && dueAfter === 0) bus.react('celebrating', { line: 'All done for today!', durationMs: 3000 })
        else bus.react('happy', { line: CHEERS[Math.floor(Math.random() * CHEERS.length)], durationMs: 3000 })
      }
      const previous = taskData(task)
      const undo = async () => {
        const back = await put(task.id, task.date, previous)
        return back ? toTask(back) : null
      }
      return { task: toTask(saved), undo }
    },
    [tasks, put, bus],
  )

  const toggleSubtask = useCallback(
    async (task: Task, index: number): Promise<Task | null> => {
      const subtasks = task.subtasks ?? []
      if (!subtasks[index]) return null
      const next = subtasks.map((s, i) => (i === index ? { ...s, done: s.done !== true } : s))
      const saved = await put(task.id, task.date, { ...taskData(task), subtasks: next })
      return saved ? toTask(saved) : null
    },
    [put],
  )

  return { tasks, loading: set.loading, error: set.error, reload, counts, add, update, remove, toggle, toggleSubtask }
}
