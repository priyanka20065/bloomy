/**
 * Weekly Planner state (Phase 9). Loads the week's `planner_note` and the read-only Planner_References
 * (`task`, `appointment`, `habit`, `habit_log`, `note`) in parallel, owns planner-note focus and block CRUD,
 * week navigation, and quick-add of a real `task` through the existing `buildTask` contract.
 * Reference lists are only read (GET); writes go only to `planner_note` and, for quick-add, `task`.
 * Uses `records` directly so per-list errors, stale-week loads and retries stay under the hook's control.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Appointment, AppointmentFull } from '../appointments'
import { emitRecordSaved } from '../bunny/activity'
import { todayISO } from '../dates'
import type { Habit, HabitData, HabitLog, HabitLogData } from '../habits'
import {
  buildPlannerNote,
  groupPlannerReferences,
  plannerClientId,
  plannerWeekDays,
  weekStartMonday,
  type DayPlan,
  type PlannerBlock,
  type PlannerNote,
  type PlannerNoteData,
} from '../planner'
import { newClientId, records, type RecordView } from '../records'
import { buildTask, type Task, type TaskData } from '../tasks'

export const PLANNER_ERRORS = Object.freeze({
  note: 'We could not load this week’s plan. Try again.',
  tasks: 'We could not load your tasks. Try again.',
  appointments: 'We could not load your appointments. Try again.',
  habits: 'We could not load your habits. Try again.',
  habitLogs: 'We could not load your habit check-ins. Try again.',
  notes: 'We could not load your notes. Try again.',
  save: 'We could not save your plan. Your change is still here. Try again.',
  quickAdd: 'We could not add that task. Try again.',
  busy: 'Still saving your last change. One moment.',
  outsideWeek: 'Pick a day in this week',
  noBlock: 'That plan is no longer here',
  changedElsewhere: 'This week’s plan was just updated elsewhere. Here is the latest. Try your change again.',
})

export type PlannerListKey = 'note' | 'tasks' | 'appointments' | 'habits' | 'habitLogs' | 'notes'
/** A planner block with its position in the planner note, so edits address the right entry. */
export interface IndexedBlock extends PlannerBlock {
  index: number
}
export interface PlannerDay extends Omit<DayPlan, 'blocks'> {
  blocks: IndexedBlock[]
}
export type BlockPatch = Partial<Pick<PlannerBlock, 'date' | 'text' | 'done'>>

export interface UsePlannerResult {
  weekStart: string
  weekDays: string[]
  today: string
  isThisWeek: boolean
  days: PlannerDay[]
  note: PlannerNote | null
  focus: string
  blocks: IndexedBlock[]
  tasks: Task[]
  appointments: Appointment[]
  habits: Habit[]
  habitLogs: HabitLog[]
  notes: RecordView<unknown>[]
  loading: boolean
  /** Load failures by list; a failed list leaves the rest usable. */
  errors: Partial<Record<PlannerListKey, string>>
  error: string | null
  reload(): Promise<void>
  prevWeek(): void
  nextWeek(): void
  goToThisWeek(): void
  saveFocus(text: string): Promise<boolean>
  addBlock(date: string, text: string): Promise<boolean>
  updateBlock(index: number, patch: BlockPatch): Promise<boolean>
  toggleBlock(index: number): Promise<boolean>
  removeBlock(index: number): Promise<boolean>
  quickAddTask(date: string, title: string): Promise<Task | null>
  pending: boolean
  actionError: string | null
  /** True when the last write failed on the network and `retry` can send it again. */
  canRetry: boolean
  retry(): Promise<boolean>
  clearActionError(): void
}

type FailedAction =
  | { kind: 'note'; weekStart: string; data: PlannerNoteData }
  | { kind: 'task'; weekStart: string; clientId: string; date: string; data: TaskData }

const NOTE_META = ['id', 'date', 'clientId'] as const
/** The day before `iso`, on UTC calendar fields so a host DST change never skips or repeats a day. */
const dayBefore = (iso: string): string => {
  const [y, m, d] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d - 1))
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${p(t.getUTCFullYear(), 4)}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`
}
/** The Monday one week before or after `weekStart`. The 7-day run from Sunday puts the next Monday at index 1. */
const shiftWeek = (weekStart: string, dir: -1 | 1): string =>
  dir === 1 ? plannerWeekDays(plannerWeekDays(weekStart)[6])[1] : weekStartMonday(dayBefore(weekStart))

const toNote = (r: RecordView<Record<string, unknown>>): PlannerNote => {
  const data = r.data && typeof r.data === 'object' ? r.data : {}
  return { ...data, blocks: Array.isArray(data.blocks) ? (data.blocks as PlannerBlock[]) : [], id: r.id, date: r.date, clientId: r.clientId }
}
const noteData = (note: PlannerNote | null): PlannerNoteData => {
  if (!note) return { blocks: [] }
  const data: Record<string, unknown> = { ...note }
  for (const k of NOTE_META) delete data[k]
  return { ...data, blocks: [...note.blocks] } as PlannerNoteData
}
const toTask = (r: RecordView<TaskData>): Task => ({ ...r.data, id: r.id, date: r.date, createdAt: r.createdAt, updatedAt: r.updatedAt })
const toHabit = (r: RecordView<HabitData>): Habit => ({ ...r.data, id: r.id, date: r.date, createdAt: r.createdAt })
/** JSON with object keys sorted, so a server that reorders keys still compares equal. */
const stableJson = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x,
  )

export function usePlanner(): UsePlannerResult {
  const mounted = useRef(false)
  const loadVersion = useRef(0)
  const busy = useRef(false)
  const [today, setToday] = useState(() => todayISO())
  const [weekStart, setWeekStart] = useState(() => weekStartMonday(todayISO()))
  const weekRef = useRef(weekStart)
  /** Bumped on each saved planner note, so a list that started before the save never overwrites it. */
  const noteWrites = useRef(0)
  /** True once the shown week's planner-note list has loaded. */
  const noteLoaded = useRef(false)
  const weekDays = useMemo(() => plannerWeekDays(weekStart), [weekStart])

  const [note, setNote] = useState<PlannerNote | null>(null)
  const [tasks, setTasks] = useState<Task[]>([])
  const [appointments, setAppointments] = useState<Appointment[]>([])
  const [habits, setHabits] = useState<Habit[]>([])
  const [habitLogs, setHabitLogs] = useState<HabitLog[]>([])
  const [notes, setNotes] = useState<RecordView<unknown>[]>([])
  const [loading, setLoading] = useState(true)
  const [errors, setErrors] = useState<Partial<Record<PlannerListKey, string>>>({})
  const [pending, setPending] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [failed, setFailed] = useState<FailedAction | null>(null)
  const noteRef = useRef<PlannerNote | null>(null)
  const applyNote = useCallback((next: PlannerNote | null) => {
    noteRef.current = next
    setNote(next)
  }, [])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      loadVersion.current += 1
    }
  }, [])

  const reload = useCallback(async (): Promise<void> => {
    const version = ++loadVersion.current
    const writes = noteWrites.current
    const days = plannerWeekDays(weekStart)
    const range = { from: days[0], to: days[6] }
    setLoading(true)
    setErrors({})
    const [n, t, a, h, l, o] = await Promise.allSettled([
      records.list<Record<string, unknown>>('planner_note', { from: weekStart, to: weekStart }),
      records.list<TaskData>('task', range),
      records.list<AppointmentFull>('appointment', range),
      records.list<HabitData>('habit'),
      records.list<HabitLogData>('habit_log', range),
      records.list<unknown>('note', range),
    ])
    if (!mounted.current || loadVersion.current !== version || weekRef.current !== weekStart) return
    const next: Partial<Record<PlannerListKey, string>> = {}
    const ok = <T,>(r: PromiseSettledResult<T[]>, key: PlannerListKey): T[] | null => {
      if (r.status === 'fulfilled' && Array.isArray(r.value)) return r.value
      next[key] = PLANNER_ERRORS[key]
      return null
    }
    const noteList = ok(n, 'note')
    if (noteList) noteLoaded.current = true
    if (noteList && noteWrites.current === writes) {
      const cid = plannerClientId(weekStart)
      const found = noteList.find((r) => r.clientId === cid) ?? noteList.find((r) => r.date === weekStart)
      applyNote(found ? toNote(found) : null)
    }
    setTasks(ok(t, 'tasks')?.map(toTask) ?? [])
    setAppointments(ok(a, 'appointments')?.filter((r) => !!r.date).map((r) => ({ ...r.data, id: r.id, date: r.date as string })) ?? [])
    setHabits(ok(h, 'habits')?.map(toHabit) ?? [])
    setHabitLogs(ok(l, 'habitLogs')?.filter((r) => !!r.date).map((r) => ({ ...r.data, id: r.id, date: r.date as string })) ?? [])
    setNotes(ok(o, 'notes') ?? [])
    setErrors(next)
    setLoading(false)
  }, [weekStart, applyNote])

  useEffect(() => {
    void reload()
  }, [reload])

  const goTo = useCallback((monday: string) => {
    if (monday === weekRef.current) return
    weekRef.current = monday
    noteLoaded.current = false
    setFailed(null)
    setActionError(null)
    applyNote(null)
    setWeekStart(monday)
  }, [applyNote])
  const prevWeek = useCallback(() => goTo(shiftWeek(weekRef.current, -1)), [goTo])
  const nextWeek = useCallback(() => goTo(shiftWeek(weekRef.current, 1)), [goTo])
  const goToThisWeek = useCallback(() => {
    const now = todayISO()
    setToday(now)
    goTo(weekStartMonday(now))
  }, [goTo])

  /** Runs one write at a time; a network failure keeps the action for `retry`. */
  const run = useCallback(async <T,>(action: FailedAction, work: () => Promise<T>, failMsg: string): Promise<T | null> => {
    busy.current = true
    setPending(true)
    setActionError(null)
    try {
      const out = await work()
      if (mounted.current) setFailed(null)
      return out
    } catch {
      if (mounted.current) {
        setFailed(action)
        setActionError(failMsg)
      }
      return null
    } finally {
      busy.current = false
      if (mounted.current) setPending(false)
    }
  }, [])

  /** First save creates the week's note (idempotent by clientId); later saves update it. */
  const persistNote = useCallback(async (action: Extract<FailedAction, { kind: 'note' }>): Promise<boolean> => {
    const current = noteRef.current
    const saved = await run(action, async () => {
      const input = { date: action.weekStart, data: action.data }
      const view = current
        ? await records.update<PlannerNoteData>('planner_note', current.id, input)
        : await records.create<PlannerNoteData>('planner_note', { ...input, clientId: plannerClientId(action.weekStart) })
      emitRecordSaved('planner_note')
      return view
    }, PLANNER_ERRORS.save)
    if (!saved || !mounted.current) return false
    noteWrites.current += 1
    if (weekRef.current !== action.weekStart) return true
    applyNote(toNote(saved as RecordView<Record<string, unknown>>))
    // An idempotent create returned a note saved elsewhere: show it rather than overwrite it.
    if (!current && stableJson(saved.data) !== stableJson(action.data)) {
      setActionError(PLANNER_ERRORS.changedElsewhere)
      return false
    }
    return true
  }, [run, applyNote])

  /** Validates the next planner-note data for the shown week, then saves it. */
  const writeNote = useCallback(async (change: (base: PlannerNoteData) => Partial<PlannerNoteData> | string): Promise<boolean> => {
    if (busy.current) {
      setActionError(PLANNER_ERRORS.busy)
      return false
    }
    // Without the week's note we cannot tell create from update, and could overwrite a saved plan.
    if (!noteLoaded.current) {
      setActionError(PLANNER_ERRORS.note)
      return false
    }
    const next = change(noteData(noteRef.current))
    if (typeof next === 'string') {
      setActionError(next)
      return false
    }
    const built = buildPlannerNote(next, weekRef.current)
    if ('error' in built) {
      setFailed(null)
      setActionError(built.error)
      return false
    }
    return persistNote({ kind: 'note', weekStart: weekRef.current, data: built.data })
  }, [persistNote])

  const saveFocus = useCallback((text: string) => writeNote((b) => ({ ...b, focus: typeof text === 'string' ? text : '' })), [writeNote])
  const addBlock = useCallback(
    (date: string, text: string) => writeNote((b) => ({ ...b, blocks: [...b.blocks, { date, text, done: false }] })),
    [writeNote],
  )
  const updateBlock = useCallback(
    (index: number, patch: BlockPatch) =>
      writeNote((b) => (b.blocks[index] ? { ...b, blocks: b.blocks.map((x, i) => (i === index ? { ...x, ...patch } : x)) } : PLANNER_ERRORS.noBlock)),
    [writeNote],
  )
  const toggleBlock = useCallback(
    (index: number) => writeNote((b) => (b.blocks[index] ? { ...b, blocks: b.blocks.map((x, i) => (i === index ? { ...x, done: x.done !== true } : x)) } : PLANNER_ERRORS.noBlock)),
    [writeNote],
  )
  const removeBlock = useCallback(
    (index: number) => writeNote((b) => (b.blocks[index] ? { ...b, blocks: b.blocks.filter((_, i) => i !== index) } : PLANNER_ERRORS.noBlock)),
    [writeNote],
  )

  const persistTask = useCallback(async (action: Extract<FailedAction, { kind: 'task' }>): Promise<Task | null> => {
    const saved = await run(action, async () => {
      const view = await records.create<TaskData>('task', { clientId: action.clientId, date: action.date, data: action.data })
      emitRecordSaved('task')
      return view
    }, PLANNER_ERRORS.quickAdd)
    if (!saved) return null
    const task = toTask(saved)
    if (mounted.current && weekRef.current === action.weekStart) setTasks((l) => [task, ...l.filter((x) => x.id !== task.id)])
    return task
  }, [run])

  /** Creates a real `task` through the Tasks contract (`buildTask`) with `date` as its due date. */
  const quickAddTask = useCallback(async (date: string, title: string): Promise<Task | null> => {
    if (busy.current) {
      setActionError(PLANNER_ERRORS.busy)
      return null
    }
    if (!plannerWeekDays(weekRef.current).includes(date)) {
      setActionError(PLANNER_ERRORS.outsideWeek)
      return null
    }
    const built = buildTask({ title }, date)
    if ('error' in built) {
      setFailed(null)
      setActionError(built.error)
      return null
    }
    return persistTask({ kind: 'task', weekStart: weekRef.current, clientId: newClientId(), date, data: built.data })
  }, [persistTask])

  const retry = useCallback(async (): Promise<boolean> => {
    if (!failed || busy.current || failed.weekStart !== weekRef.current) return false
    return failed.kind === 'note' ? persistNote(failed) : (await persistTask(failed)) !== null
  }, [failed, persistNote, persistTask])

  const clearActionError = useCallback(() => {
    setActionError(null)
    setFailed(null)
  }, [])

  const blocks = useMemo<IndexedBlock[]>(() => (note?.blocks ?? []).map((b, index) => ({ date: b.date, text: b.text, done: b.done === true, index })), [note])
  const days = useMemo<PlannerDay[]>(
    () =>
      groupPlannerReferences({ weekStart, today, tasks, appointments, habits, habitLogs, notes, note }).map((d) => ({
        ...d,
        blocks: blocks.filter((b) => b.date === d.date),
      })),
    [weekStart, today, tasks, appointments, habits, habitLogs, notes, note, blocks],
  )
  const firstError = (Object.values(errors).find(Boolean) as string | undefined) ?? null

  return {
    weekStart, weekDays, today, isThisWeek: weekStart === weekStartMonday(today), days, note,
    focus: typeof note?.focus === 'string' ? note.focus : '', blocks,
    tasks, appointments, habits, habitLogs, notes, loading, errors, error: firstError, reload,
    prevWeek, nextWeek, goToThisWeek, saveFocus, addBlock, updateBlock, toggleBlock, removeBlock, quickAddTask,
    pending, actionError, canRetry: !pending && failed !== null && failed.weekStart === weekStart, retry, clearActionError,
  }
}
