import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useProfile } from '../auth'
import { emitRecordSaved } from '../bunny/activity'
import { pickLine } from '../bunny/lines'
import { useBunnyBus } from '../bunny/reactionBus'
import { addDays, parseISO, toISO } from '../dates'
import {
  crossedGoal,
  validGoals,
  weeklyBuckets,
  type DayActivity,
  dayActivities,
  fitnessReaction,
  lowEnergyToday,
  prepareActivity,
  resolveGoals,
  type ActivityGoals,
  stepsClientId,
  type ActivityData,
  type ActivityEntry,
  type StepsData,
  type WorkoutForm,
} from '../fitness'
import type { MoodData } from '../mood'
import { useOptionalOffline } from '../offline/OfflineProvider'
import { records, type RecordView } from '../records'
import type { WellnessData } from '../wellness'
import { useToast } from '../../components/ui/Toast'
import { useRecordSet } from './useRecordSet'

export const FITNESS_DAYS = 30

/** A Queued_Entry of type activity_log for today, shown with the Waiting_Marker until Replay confirms it. */
export interface WaitingActivity {
  clientId: string
  date: string
  data: ActivityData
}

/**
 * Steps, workouts, goals and the "low energy today" signal for the Fitness page (last 30 days).
 * Returns { goals, loading, error, reload, stepsByDate, todaySteps, activities, waiting, days, weeks, lowEnergy,
 *   saveSteps(date, StepsData), addWorkout(date, WorkoutForm), editWorkout(id, date, WorkoutForm), removeWorkout(id),
 *   logRoutine(ActivityData), saveGoals(ActivityGoals) }. Writes resolve true / false and never throw.
 * weeks are four 7-day buckets (oldest first) ending today; the last one is the current rolling week.
 * New activity_log creates (addWorkout, logRoutine) go through the offline path inside OfflineProvider and
 * resolve true when saved or queued; only a server-confirmed save reacts. Steps, edits and deletes stay online-only.
 * waiting lists today's Queued_Entries of type activity_log (Requirements 13.1, 13.3), deduped by clientId and
 * never counted in days, weeks or Bunny reactions; it is always empty outside OfflineProvider.
 */
export function useFitness(today: string) {
  const bus = useBunnyBus()
  const toast = useToast()
  const { profile, patchProfile } = useProfile()
  const from = useMemo(() => toISO(addDays(parseISO(today), -(FITNESS_DAYS - 1))), [today])
  const stepsSet = useRecordSet<StepsData>('steps_log', { from, to: today })
  const actSet = useRecordSet<ActivityData>('activity_log', { from, to: today })
  const offline = useOptionalOffline()
  const createOffline = offline?.createOffline
  const waitingFor = offline?.waiting
  // activity_log records created through the offline path and confirmed by the server. useRecordSet only
  // learns about its own creates, so these sit on top of its items until a reload lists them.
  const [offlineSaved, setOfflineSaved] = useState<RecordView<ActivityData>[]>([])
  const actItems = useMemo(() => {
    if (offlineSaved.length === 0) return actSet.items
    const known = new Set(actSet.items.map((r) => r.id))
    return [...offlineSaved.filter((r) => !known.has(r.id)), ...actSet.items]
  }, [offlineSaved, actSet.items])
  const queued = useMemo(() => (waitingFor ? waitingFor('activity_log', today) : []), [waitingFor, today])
  // A waiting entry whose clientId already shows as a confirmed record (or repeats) is listed once.
  const waiting: WaitingActivity[] = useMemo(() => {
    if (queued.length === 0) return []
    const seen = new Set(actItems.map((r) => r.clientId).filter((c): c is string => !!c))
    const out: WaitingActivity[] = []
    for (const e of queued) {
      if (seen.has(e.clientId)) continue
      seen.add(e.clientId)
      out.push({ clientId: e.clientId, date: today, data: e.data as ActivityData })
    }
    return out
  }, [queued, actItems, today])
  // When a waiting entry leaves the queue (Replay confirmed or dropped it), list activity_log again so a
  // confirmed record replaces it (Requirement 13.3). This refresh keeps `loading` false, so the page and
  // any half-filled form stay mounted.
  const waitingIds = queued.map((e) => e.clientId).join(',')
  const prevWaiting = useRef(waitingIds)
  const confirmSeq = useRef(0)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    const before = prevWaiting.current
    prevWaiting.current = waitingIds
    if (!before) return
    const now = new Set(waitingIds ? waitingIds.split(',') : [])
    if (!before.split(',').some((id) => !now.has(id))) return
    const seq = ++confirmSeq.current
    records.list<ActivityData>('activity_log', { from, to: today }).then(
      (list) => {
        if (mounted.current && seq === confirmSeq.current) setOfflineSaved(list)
      },
      () => undefined,
    )
  }, [waitingIds, from, today])
  const [moods, setMoods] = useState<string[]>([])
  const [energy, setEnergy] = useState<number | undefined>()
  useEffect(() => {
    let alive = true
    records.list<MoodData>('mood_log', { from: today, to: today }).then((l) => alive && setMoods(l.map((r) => r.data.mood)), () => undefined)
    records.list<WellnessData>('wellness_log', { from: today, to: today }).then((l) => alive && setEnergy(l[0]?.data.energy), () => undefined)
    return () => {
      alive = false
    }
  }, [today])
  const goals = resolveGoals(profile.activityGoals)
  const stepsByDate = useMemo(() => new Map(stepsSet.items.filter((r) => !!r.date && typeof r.data.steps === 'number').map((r) => [r.date as string, r.data.steps])), [stepsSet.items])
  const activities: ActivityEntry[] = useMemo(
    () => actItems.filter((r) => !!r.date).map((r) => ({ ...r.data, id: r.id, date: r.date as string })),
    [actItems],
  )
  const days = useMemo(() => dayActivities(Array.from({ length: FITNESS_DAYS }, (_, i) => toISO(addDays(parseISO(from), i))), stepsByDate, activities), [from, stepsByDate, activities])
  const weeks = useMemo(() => weeklyBuckets(today, 4, new Map(days.map((d) => [d.date, d] as [string, DayActivity]))), [today, days])
  const todaySteps = stepsByDate.get(today) ?? 0
  const lowEnergy = lowEnergyToday({ moods, energy })
  const { create: createSteps, update: updateSteps } = stepsSet
  const { create: createAct, update: updateAct, remove: removeAct } = actSet
  const { items: stepItems } = stepsSet

  /** Saves today's (or another day's) steps. The bunny celebrates the first time today's total reaches the goal. */
  const saveSteps = useCallback(
    async (date: string, data: StepsData): Promise<boolean> => {
      const existing = stepItems.find((r) => r.date === date)
      const before = existing?.data.steps ?? 0
      let saved = existing ? await updateSteps(existing.id, date, data) : await createSteps(date, data, stepsClientId(date))
      if (saved && !existing && JSON.stringify(saved.data) !== JSON.stringify(data)) saved = await updateSteps(saved.id, date, data)
      if (!saved) return false
      if (date === today && crossedGoal(before, data.steps, goals.stepsPerDay)) bus.react('celebrating', { durationMs: 3500, line: pickLine('celebrating') })
      return true
    },
    [stepItems, updateSteps, createSteps, today, goals.stepsPerDay, bus],
  )
  const reactTo = useCallback(
    (min: number) => {
      const r = fitnessReaction(min)
      bus.react(r.state, { line: r.line, durationMs: 3500 })
    },
    [bus],
  )
  /**
   * Creates a new activity_log. Inside OfflineProvider it goes through createOffline (queued when offline or
   * on a Network_Failure); outside it uses the online-only record set. 'saved' is a server-confirmed record;
   * 'queued' waits on the device; 'failed' already showed its Quiet_Error, so the caller keeps its values.
   */
  const createActivity = useCallback(
    async (date: string, data: ActivityData): Promise<'saved' | 'queued' | 'failed'> => {
      if (!createOffline) return (await createAct(date, data)) ? 'saved' : 'failed'
      const r = await createOffline<ActivityData>('activity_log', date, data)
      if (r.kind === 'saved') {
        setOfflineSaved((l) => [r.record, ...l.filter((x) => x.id !== r.record.id)])
        emitRecordSaved('activity_log')
        return 'saved'
      }
      return r.kind === 'queued' ? 'queued' : 'failed'
    },
    [createOffline, createAct],
  )
  const addWorkout = useCallback(
    async (date: string, form: WorkoutForm): Promise<boolean> => {
      const p = prepareActivity(form)
      if ('error' in p) {
        toast.show(p.error, 'error')
        return false
      }
      const outcome = await createActivity(date, p.data)
      if (outcome === 'saved') reactTo(p.data.durationMin)
      return outcome !== 'failed'
    },
    [createActivity, reactTo, toast],
  )
  const editWorkout = useCallback(
    async (id: string, date: string, form: WorkoutForm): Promise<boolean> => {
      const p = prepareActivity(form)
      if ('error' in p) {
        toast.show(p.error, 'error')
        return false
      }
      const saved = await updateAct(id, date, p.data)
      if (saved) setOfflineSaved((l) => (l.some((r) => r.id === id) ? l.map((r) => (r.id === id ? saved : r)) : l))
      return saved !== null
    },
    [updateAct, toast],
  )
  const removeWorkout = useCallback(
    async (id: string): Promise<boolean> => {
      const ok = await removeAct(id)
      if (ok) setOfflineSaved((l) => (l.some((r) => r.id === id) ? l.filter((r) => r.id !== id) : l))
      return ok
    },
    [removeAct],
  )
  /** Logs a finished guided routine as an activity_log with its routineId. */
  const logRoutine = useCallback(
    async (data: ActivityData): Promise<boolean> => {
      const outcome = await createActivity(today, data)
      if (outcome === 'saved') reactTo(data.durationMin)
      return outcome !== 'failed'
    },
    [createActivity, today, reactTo],
  )
  const saveGoals = useCallback(
    async (g: ActivityGoals): Promise<boolean> => {
      if (!validGoals(g)) {
        toast.show('Check the goal numbers', 'error')
        return false
      }
      try {
        await patchProfile({ activityGoals: { stepsPerDay: g.stepsPerDay, activeMinPerWeek: g.activeMinPerWeek, workoutsPerWeek: g.workoutsPerWeek } })
        return true
      } catch (e) {
        toast.show(e instanceof Error ? e.message : 'Could not save', 'error')
        return false
      }
    },
    [patchProfile, toast],
  )
  const error = stepsSet.error ?? actSet.error
  const reload = useCallback(async () => {
    await Promise.all([stepsSet.reload(), actSet.reload()])
  }, [stepsSet, actSet])
  return {
    goals,
    loading: stepsSet.loading || actSet.loading,
    error,
    reload,
    stepsByDate,
    todaySteps,
    activities,
    waiting,
    days,
    weeks,
    lowEnergy,
    saveSteps,
    addWorkout,
    editWorkout,
    removeWorkout,
    logRoutine,
    saveGoals,
  }
}
