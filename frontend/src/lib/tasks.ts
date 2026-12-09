import { addDays, daysBetween, parseISO, toISO } from './dates'

export const PRIORITIES = ['low', 'medium', 'high'] as const
export type Priority = (typeof PRIORITIES)[number]
export const TASK_CATEGORIES = ['personal', 'health', 'work', 'home', 'errands', 'self_care', 'other'] as const
export type TaskCategory = (typeof TASK_CATEGORIES)[number]
export const CATEGORY_INFO: Record<TaskCategory, { label: string; icon: string }> = {
  personal: { label: 'Personal', icon: 'person' },
  health: { label: 'Health', icon: 'favorite' },
  work: { label: 'Work', icon: 'work' },
  home: { label: 'Home', icon: 'home' },
  errands: { label: 'Errands', icon: 'shopping_bag' },
  self_care: { label: 'Self-care', icon: 'spa' },
  other: { label: 'Other', icon: 'more_horiz' },
}
export const ENERGY = ['low', 'medium', 'high'] as const
export type Energy = (typeof ENERGY)[number]
export const REPEATS = ['none', 'daily', 'weekdays', 'weekly', 'monthly'] as const
export type Repeat = (typeof REPEATS)[number]
export const REPEAT_LABEL: Record<Repeat, string> = {
  none: 'Does not repeat',
  daily: 'Every day',
  weekdays: 'Every weekday',
  weekly: 'Every week',
  monthly: 'Every month',
}
export const TASK_LIMITS = { title: 200, notes: 2000, subtasks: 30, subtaskText: 200 } as const

export interface Subtask {
  text: string
  done?: boolean
}
export interface TaskData extends Record<string, unknown> {
  title: string
  notes?: string
  done?: boolean
  doneOn?: string
  dueTime?: string
  priority?: Priority
  category?: TaskCategory
  energy?: Energy
  repeat?: Repeat
  subtasks?: Subtask[]
  timesDone?: number
  lastDoneOn?: string
  addedBy?: 'partner'
}
export interface Task extends TaskData {
  id: string
  date: string | null
  createdAt?: string
  updatedAt?: string
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const validDate = (s: unknown): s is string => typeof s === 'string' && DATE_RE.test(s) && toISO(parseISO(s)) === s
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v)

/** Validates and cleans a task for saving. `due` becomes the record date (null = no due date). */
export function buildTask(input: Partial<TaskData>, due: string | null): { data: TaskData; date: string | null } | { error: string } {
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  if (!title) return { error: 'Give your task a name' }
  if (title.length > TASK_LIMITS.title) return { error: 'Task names can be at most 200 characters' }
  const notes = typeof input.notes === 'string' ? input.notes.trim() : ''
  if (notes.length > TASK_LIMITS.notes) return { error: 'Notes can be at most 2,000 characters' }
  const date = validDate(due) ? due : null
  const dueTime = TIME_RE.test(String(input.dueTime ?? '')) ? (input.dueTime as string) : undefined
  if (dueTime && !date) return { error: 'Pick a date for the time' }
  const repeat = oneOf(REPEATS, input.repeat) && input.repeat !== 'none' ? input.repeat : undefined
  if (repeat && !date) return { error: 'Pick a start date for a repeating task' }

  const data: TaskData = { title }
  if (notes) data.notes = notes
  if (input.done === true) {
    data.done = true
    if (validDate(input.doneOn)) data.doneOn = input.doneOn
  }
  if (dueTime) data.dueTime = dueTime
  if (oneOf(PRIORITIES, input.priority)) data.priority = input.priority
  if (oneOf(TASK_CATEGORIES, input.category)) data.category = input.category
  if (oneOf(ENERGY, input.energy)) data.energy = input.energy
  if (repeat) data.repeat = repeat
  const subtasks: Subtask[] = []
  for (const s of Array.isArray(input.subtasks) ? input.subtasks : []) {
    const text = typeof s?.text === 'string' ? s.text.trim().slice(0, TASK_LIMITS.subtaskText) : ''
    if (!text) continue
    subtasks.push(s.done === true ? { text, done: true } : { text })
    if (subtasks.length >= TASK_LIMITS.subtasks) break
  }
  if (subtasks.length) data.subtasks = subtasks
  if (typeof input.timesDone === 'number' && Number.isInteger(input.timesDone) && input.timesDone >= 0 && input.timesDone <= 100000) data.timesDone = input.timesDone
  if (validDate(input.lastDoneOn)) data.lastDoneOn = input.lastDoneOn
  // Set by the server for tasks a partner added; kept so the label survives the owner's edits.
  if (input.addedBy === 'partner') data.addedBy = 'partner'
  return { data, date }
}

const lastDayOfMonth = (y: number, m: number) => new Date(y, m + 1, 0).getDate()

/**
 * The next due date after `date`. Monthly keeps the day of month, clamped to the month's last day
 * (Jan 31 -> Feb 28/29). Pass `anchorDay` (the original day of month) to avoid drifting after a clamp;
 * it defaults to the day of `date`. Stored tasks only keep their current date, so a clamped task
 * continues from the clamped day (Jan 31 -> Feb 28 -> Mar 28).
 */
export function nextDue(date: string, repeat: Exclude<Repeat, 'none'>, anchorDay?: number): string {
  const d = parseISO(date)
  if (repeat === 'daily') return toISO(addDays(d, 1))
  if (repeat === 'weekly') return toISO(addDays(d, 7))
  if (repeat === 'weekdays') {
    let n = addDays(d, 1)
    while (n.getDay() === 0 || n.getDay() === 6) n = addDays(n, 1)
    return toISO(n)
  }
  const day = anchorDay ?? d.getDate()
  const y = d.getFullYear() + Math.floor((d.getMonth() + 1) / 12)
  const m = (d.getMonth() + 1) % 12
  return toISO(new Date(y, m, Math.min(day, lastDayOfMonth(y, m))))
}

/** First occurrence strictly after `today`, stepping from `date`. Monthly steps keep the original day of month. */
export function nextDueAfter(date: string, repeat: Exclude<Repeat, 'none'>, today: string): string {
  const anchor = parseISO(date).getDate()
  let cur = nextDue(date, repeat, anchor)
  // Always advances at least once, so finishing a task early also moves it on.
  // shortcut: steps one occurrence at a time; fine for tasks overdue by years, not for centuries
  for (let i = 0; i < 100000 && cur <= today; i++) cur = nextDue(cur, repeat, anchor)
  return cur
}

export type TaskGroupKey = 'overdue' | 'today' | 'tomorrow' | 'week' | 'later' | 'someday' | 'done'
export const GROUP_LABEL: Record<TaskGroupKey, string> = {
  overdue: 'Overdue',
  today: 'Today',
  tomorrow: 'Tomorrow',
  week: 'This week',
  later: 'Later',
  someday: 'No date',
  done: 'Done',
}
const GROUP_ORDER: TaskGroupKey[] = ['overdue', 'today', 'tomorrow', 'week', 'later', 'someday', 'done']
const PRIORITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 }

function compareDue(a: Task, b: Task): number {
  return (
    (a.date ?? '').localeCompare(b.date ?? '') ||
    (a.dueTime ? 0 : 1) - (b.dueTime ? 0 : 1) ||
    (a.dueTime ?? '').localeCompare(b.dueTime ?? '') ||
    (PRIORITY_RANK[a.priority ?? ''] ?? 3) - (PRIORITY_RANK[b.priority ?? ''] ?? 3) ||
    (a.createdAt ?? '').localeCompare(b.createdAt ?? '')
  )
}

function groupOf(t: Task, today: string): TaskGroupKey {
  if (t.done === true) return 'done'
  if (!t.date) return 'someday'
  const diff = daysBetween(parseISO(today), parseISO(t.date))
  if (diff < 0) return 'overdue'
  if (diff === 0) return 'today'
  if (diff === 1) return 'tomorrow'
  return diff <= 6 ? 'week' : 'later'
}

export function groupTasks<T extends Task>(tasks: readonly T[], today: string): { key: TaskGroupKey; label: string; tasks: T[] }[] {
  const buckets = new Map<TaskGroupKey, T[]>()
  for (const t of tasks) {
    const k = groupOf(t, today)
    buckets.set(k, [...(buckets.get(k) ?? []), t])
  }
  return GROUP_ORDER.filter((k) => buckets.has(k)).map((key) => {
    const list = buckets.get(key) as T[]
    list.sort(key === 'done' ? (a, b) => (b.doneOn ?? '').localeCompare(a.doneOn ?? '') : compareDue)
    return { key, label: GROUP_LABEL[key], tasks: list }
  })
}

export interface TaskFilter {
  query?: string
  category?: TaskCategory | null
  energy?: Energy | null
  view?: 'all' | 'today' | 'upcoming' | 'someday' | 'done'
}

export const isOverdue = (task: Task, today: string): boolean => task.done !== true && !!task.date && task.date < today

export function filterTasks<T extends Task>(tasks: readonly T[], f: TaskFilter, today: string): T[] {
  const view = f.view ?? 'all'
  const q = f.query?.trim().toLowerCase() ?? ''
  return tasks.filter((t) => {
    const done = t.done === true
    if (view === 'done' ? !done : done) return false
    if (view === 'today' && !(t.date && t.date <= today)) return false
    if (view === 'upcoming' && !(t.date && t.date > today)) return false
    if (view === 'someday' && t.date) return false
    if (f.category && t.category !== f.category) return false
    if (f.energy && t.energy !== f.energy) return false
    if (q) {
      const hay = [t.title, t.notes ?? '', ...(t.subtasks ?? []).map((s) => s.text)].join('\n').toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
}

/** The task's stored data without the record fields (id, date, createdAt, updatedAt). */
export function taskData(task: Task): TaskData {
  const { id: _id, date: _date, createdAt: _c, updatedAt: _u, ...data } = task
  return data
}

export function completeTask(task: Task, today: string): { data: TaskData; date: string | null } {
  const data = taskData(task)
  if (task.repeat && task.repeat !== 'none' && task.date) {
    delete data.done
    delete data.doneOn
    data.timesDone = (task.timesDone ?? 0) + 1
    data.lastDoneOn = today
    if (data.subtasks) data.subtasks = data.subtasks.map((s) => ({ text: s.text }))
    return { data, date: nextDueAfter(task.date, task.repeat, today) }
  }
  return { data: { ...data, done: true, doneOn: today }, date: task.date }
}

export function reopenTask(task: Task): { data: TaskData; date: string | null } {
  const data = taskData(task)
  delete data.done
  delete data.doneOn
  return { data, date: task.date }
}

export function todayCounts(tasks: readonly Task[], today: string): { open: number; dueToday: number; overdue: number; doneToday: number } {
  const c = { open: 0, dueToday: 0, overdue: 0, doneToday: 0 }
  for (const t of tasks) {
    if (t.done !== true) {
      c.open++
      if (t.date === today) c.dueToday++
      else if (t.date && t.date < today) c.overdue++
    }
    if (t.doneOn === today || t.lastDoneOn === today) c.doneToday++
  }
  return c
}

export function subtaskProgress(task: Pick<Task, 'subtasks'>): { done: number; total: number } {
  const s = task.subtasks ?? []
  return { done: s.filter((x) => x.done === true).length, total: s.length }
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function dueLabel(task: Pick<Task, 'date' | 'dueTime'>, today: string): string | null {
  if (!task.date) return null
  const diff = daysBetween(parseISO(today), parseISO(task.date))
  const time = task.dueTime ? `, ${task.dueTime}` : ''
  if (diff === 0) return `Today${time}`
  if (diff === 1) return `Tomorrow${time}`
  if (diff === -1) return `Yesterday${time}`
  const d = parseISO(task.date)
  const year = d.getFullYear() !== parseISO(today).getFullYear() ? ` ${d.getFullYear()}` : ''
  return `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}${year}${time}`
}
