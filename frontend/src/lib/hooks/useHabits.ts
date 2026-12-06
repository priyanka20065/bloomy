import { useCallback, useMemo } from 'react'
import { useToast } from '../../components/ui/Toast'
import { useBunnyBus } from '../bunny/reactionBus'
import { addDays, parseISO, toISO, todayISO } from '../dates'
import {
  PLANTS,
  STREAK_MILESTONES,
  buildHabit,
  completionRate,
  countOn,
  growthStage,
  habitLogClientId,
  isDueOn,
  isDoneOn,
  isThirsty,
  streak,
  targetOf,
  todaySummary,
  totalDone,
  type GrowthStage,
  type Habit,
  type HabitData,
  type HabitLog,
  type HabitLogData,
} from '../habits'
import type { RecordView } from '../records'
import { useRecordSet } from './useRecordSet'

export interface HabitStats {
  current: number
  best: number
  rate30: number | null
  total: number
  stage: GrowthStage
  thirsty: boolean
  countToday: number
  doneToday: boolean
  dueToday: boolean
}

const LOG_DAYS = 400
const toHabit = (r: RecordView<HabitData>): Habit => ({ ...r.data, id: r.id, date: r.date, createdAt: r.createdAt })
const plantLabel = (h: Habit) => (PLANTS.find((p) => p.id === h.plant)?.label ?? 'plant').toLowerCase()

/**
 * Habit Garden data: habits (plants) and their daily check-ins. Writes never throw; on failure a toast
 * shows and they resolve null / false.
 */
export function useHabits() {
  const bus = useBunnyBus()
  const toast = useToast()
  const today = useMemo(() => todayISO(), [])
  const from = useMemo(() => toISO(addDays(parseISO(today), -(LOG_DAYS - 1))), [today])
  const habitSet = useRecordSet<HabitData>('habit')
  const logSet = useRecordSet<HabitLogData>('habit_log', { from, to: today })

  const all = useMemo(
    () => [...habitSet.items].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)).map(toHabit),
    [habitSet.items],
  )
  const habits = useMemo(() => all.filter((h) => !h.archived), [all])
  const archived = useMemo(() => all.filter((h) => h.archived), [all])
  const logs: HabitLog[] = useMemo(() => logSet.items.filter((r) => !!r.date).map((r) => ({ ...r.data, id: r.id, date: r.date as string })), [logSet.items])
  const summary = useMemo(() => todaySummary(habits, logs, today), [habits, logs, today])

  const statsOf = useCallback(
    (habit: Habit): HabitStats => {
      const s = streak(habit, logs, today)
      const total = totalDone(habit, logs)
      return {
        current: s.current,
        best: s.best,
        rate30: completionRate(habit, logs, today),
        total,
        stage: growthStage(total),
        thirsty: isThirsty(habit, logs, today),
        countToday: countOn(logs, habit.id, today),
        doneToday: isDoneOn(habit, logs, today),
        dueToday: isDueOn(habit, today),
      }
    },
    [logs, today],
  )

  const { create: createHabit, update: updateRec, remove: removeHabit } = habitSet
  const { create: createLog, update: updateLog, remove: removeLog } = logSet

  const addHabit = useCallback(
    async (input: Partial<HabitData>): Promise<Habit | null> => {
      const built = buildHabit(input)
      if ('error' in built) {
        toast.show(built.error, 'error')
        return null
      }
      const saved = await createHabit(today, built.data)
      return saved ? toHabit(saved) : null
    },
    [createHabit, today, toast],
  )

  const updateHabit = useCallback(
    async (habit: Habit, patch: Partial<HabitData>): Promise<Habit | null> => {
      const { id: _id, date: _date, createdAt: _created, ...current } = habit
      const merged: Partial<HabitData> = { ...current, ...patch }
      for (const k of Object.keys(merged)) if (merged[k] === undefined) delete merged[k]
      const built = buildHabit(merged)
      if ('error' in built) {
        toast.show(built.error, 'error')
        return null
      }
      const saved = await updateRec(habit.id, habit.date, built.data)
      return saved ? toHabit(saved) : null
    },
    [updateRec, toast],
  )

  const setArchived = useCallback((habit: Habit, value: boolean) => updateHabit(habit, { archived: value }), [updateHabit])

  const deleteHabit = useCallback(
    async (habit: Habit): Promise<boolean> => {
      for (const l of logs.filter((x) => x.habitId === habit.id)) await removeLog(l.id)
      return removeHabit(habit.id)
    },
    [logs, removeLog, removeHabit],
  )

  const react = useCallback(
    (habit: Habit, nextLogs: HabitLog[]) => {
      const n = streak(habit, nextLogs, today).current
      if (STREAK_MILESTONES.includes(n)) {
        bus.react('celebrating', { durationMs: 3500, line: `${n} days in a row! Your ${plantLabel(habit)} is thriving.` })
      } else if (habits.filter((h) => isDueOn(h, today)).every((h) => isDoneOn(h, nextLogs, today))) {
        bus.react('celebrating', { durationMs: 3500, line: 'Your whole garden is watered today!' })
      } else {
        bus.react('happy', { durationMs: 3000, line: `Watered! Your ${plantLabel(habit)} says thank you.` })
      }
    },
    [bus, habits, today],
  )

  const setCount = useCallback(
    async (habit: Habit, date: string, count: number): Promise<boolean> => {
      if (date > today) {
        toast.show("That day hasn't come yet. Water it when it does.", 'error')
        return false
      }
      const next = Math.min(20, Math.max(0, Math.trunc(Number.isFinite(count) ? count : 0)))
      const existing = logs.find((l) => l.habitId === habit.id && l.date === date)
      const before = existing?.count ?? 0
      if (next === 0) return existing ? removeLog(existing.id) : true
      if (existing && existing.count === next) return true
      const data: HabitLogData = { habitId: habit.id, count: next }
      if (existing?.note) data.note = existing.note
      let saved = existing ? await updateLog(existing.id, date, data) : await createLog(date, data, habitLogClientId(habit.id, date))
      if (saved && !existing && saved.data.count !== next) saved = await updateLog(saved.id, date, { ...saved.data, count: next })
      if (!saved) return false
      const target = targetOf(habit)
      if (date === today && before < target && next >= target) {
        const rest = logs.filter((l) => !(l.habitId === habit.id && l.date === date))
        react(habit, [...rest, { ...data, id: saved.id, date }])
      }
      return true
    },
    [logs, today, toast, removeLog, updateLog, createLog, react],
  )

  const checkIn = useCallback(
    async (habit: Habit, date: string = today): Promise<boolean> => {
      const cur = countOn(logs, habit.id, date)
      if (cur >= targetOf(habit)) return true
      return setCount(habit, date, cur + 1)
    },
    [logs, today, setCount],
  )

  const undoCheckIn = useCallback(
    async (habit: Habit, date: string = today): Promise<boolean> => {
      const cur = countOn(logs, habit.id, date)
      return cur === 0 ? true : setCount(habit, date, cur - 1)
    },
    [logs, today, setCount],
  )

  const reload = useCallback(async () => {
    await Promise.all([habitSet.reload(), logSet.reload()])
  }, [habitSet, logSet])

  return {
    habits,
    archived,
    logs,
    loading: habitSet.loading || logSet.loading,
    error: habitSet.error ?? logSet.error,
    reload,
    today,
    summary,
    statsOf,
    addHabit,
    updateHabit,
    setArchived,
    deleteHabit,
    setCount,
    checkIn,
    undoCheckIn,
  }
}
