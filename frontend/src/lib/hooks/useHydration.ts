import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth, useProfile } from '../auth'
import { emitRecordSaved } from '../bunny/activity'
import { useBunnyBus } from '../bunny/reactionBus'
import { addDays, parseISO, todayISO, toISO } from '../dates'
import { hydrationStreak, waterByDate, waterSeries } from '../nutrition'
import { useOptionalOffline } from '../offline/OfflineProvider'
import type { QueuedSave } from '../offline/offlineCreate'
import type { RecordView } from '../records'
import { DEFAULT_WATER_GOAL_ML, reactToDrink, sumWater, type WaterData } from './useWater'
import { useRecordSet } from './useRecordSet'

export const GLASS_ML = 250
export const HISTORY_DAYS = 14
export const GOAL_MIN = 500
export const GOAL_MAX = 6000
export const MAX_LOG_ML = 5000

/**
 * Water for the last 14 days with log, undo, delete, goal and streak.
 * New logs go through the offline path when OfflineProvider is present (Task 10.10); edits and deletes stay online-only.
 * Inside the provider, today's waiting entries are returned as `waiting` and counted in `total` (Task 11.2).
 * shortcut: every past day is judged against today's goal, not the goal that applied then; fine until goal history is stored.
 */
export function useHydration() {
  const bus = useBunnyBus()
  const offline = useOptionalOffline()
  const { patchProfile } = useAuth()
  const { profile } = useProfile()
  const today = todayISO()
  const from = toISO(addDays(parseISO(today), -(HISTORY_DAYS - 1)))
  const { items: listed, loading, error, reload, create, remove: removeListed } = useRecordSet<WaterData>('water', { from, to: today })
  // Records saved through the offline path; useRecordSet does not see them, so they are merged in front (deduped by id).
  const [savedOffline, setSavedOffline] = useState<RecordView<WaterData>[]>([])
  const items = useMemo(() => {
    if (savedOffline.length === 0) return listed
    const ids = new Set(listed.map((r) => r.id))
    return [...savedOffline.filter((r) => !ids.has(r.id)), ...listed]
  }, [savedOffline, listed])
  const goal = profile.waterGoalMl && profile.waterGoalMl > 0 ? profile.waterGoalMl : DEFAULT_WATER_GOAL_ML
  const todayItems = useMemo(() => items.filter((r) => r.date === today), [items, today])
  // Today's waiting entries (Requirement 13.1), minus any whose clientId already shows as a confirmed record.
  // As in useWater, the day's total counts them once; history and streak use confirmed records only.
  const waiting = useMemo(() => {
    if (!offline) return []
    const listed = new Set(todayItems.map((r) => r.clientId))
    return offline.waiting('water', today).filter((e) => !listed.has(e.clientId))
  }, [offline, today, todayItems])
  const total = sumWater(todayItems) + waiting.reduce((s, e) => s + (Number(e.data?.ml) || 0), 0)

  // When a waiting entry leaves the queue (Replay confirmed or dropped it), reload so the confirmed
  // record replaces it (Requirement 13.3). Same pattern as useWater.
  const queuedIds = offline
    ? offline
        .waiting('water', today)
        .map((e) => e.clientId)
        .join(',')
    : ''
  const prevQueued = useRef(queuedIds)
  useEffect(() => {
    const before = prevQueued.current
    prevQueued.current = queuedIds
    if (!before) return
    const now = new Set(queuedIds ? queuedIds.split(',') : [])
    if (before.split(',').some((id) => !now.has(id))) void reload()
  }, [queuedIds, reload])
  const byDate = useMemo(() => waterByDate(items), [items])
  const series = useMemo(() => waterSeries(byDate, goal, today, HISTORY_DAYS), [byDate, goal, today])
  const streak = useMemo(() => hydrationStreak(byDate, goal, today), [byDate, goal, today])
  /** Newest entry of today: the greatest createdAt, else the first in the list (new entries are added at the front). */
  const last = useMemo(() => todayItems.reduce<(typeof todayItems)[number] | null>((a, r) => (a === null || r.createdAt > a.createdAt ? r : a), null), [todayItems])

  const addMl = useCallback(
    async (ml: number): Promise<RecordView<WaterData> | QueuedSave | null> => {
      if (!offline) {
        reactToDrink(bus, total, ml, goal)
        return create(today, { ml })
      }
      // 'queued' is stored on the device (no server record, no success or Bunny event) and resolves to a QueuedSave;
      // 'rejected' is toasted by the provider and resolves to null so callers keep the entered value.
      const r = await offline.createOffline<WaterData>('water', today, { ml })
      if (r.kind === 'queued') return { queued: true, clientId: r.clientId }
      if (r.kind !== 'saved') return null
      setSavedOffline((l) => [r.record, ...l.filter((x) => x.id !== r.record.id)])
      emitRecordSaved('water')
      reactToDrink(bus, total, ml, goal)
      return r.record
    },
    [offline, bus, create, goal, today, total],
  )
  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      const ok = await removeListed(id)
      if (ok) setSavedOffline((l) => l.filter((r) => r.id !== id))
      return ok
    },
    [removeListed],
  )
  const undoLast = useCallback(() => (last ? remove(last.id) : Promise.resolve(false)), [last, remove])
  const setGoal = useCallback(
    async (ml: number) => {
      try {
        await patchProfile({ waterGoalMl: ml })
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Could not save your goal'
      }
    },
    [patchProfile],
  )
  return { items: todayItems, waiting, total, goal, loading, error, reload, addMl, undoLast, remove, setGoal, series, streak, reminders: profile.waterReminders, canUndo: last !== null }
}
