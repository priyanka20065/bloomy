import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useAuth } from '../auth'
import { emitRecordSaved } from '../bunny/activity'
import { pickLine } from '../bunny/lines'
import { useBunnyBus, type ReactionBus } from '../bunny/reactionBus'
import { useOptionalOffline } from '../offline/OfflineProvider'
import { newClientId, type RecordView } from '../records'
import { useTodayRecords } from './useTodayRecords'

export const DEFAULT_WATER_GOAL_ML = 2200

export interface WaterData extends Record<string, unknown> {
  ml: number
}

export function sumWater(items: RecordView<WaterData>[]): number {
  return items.reduce((s, r) => s + (Number(r.data?.ml) || 0), 0)
}

/** Drinking on every log; Celebrating on top of it when this log takes the day from below the goal to the goal. */
export function reactToDrink(bus: ReactionBus, before: number, ml: number, goal: number): void {
  bus.react('drinking', { line: pickLine('drinking') })
  if (before < goal && before + ml >= goal) bus.react('celebrating', { line: pickLine('celebrating') })
}

/**
 * Today's water total and quick add for Home and the Nutrition hydration widget.
 * Inside OfflineProvider, adds go through the offline path (Task 10.11, Requirements 12.1-12.3, 13.5):
 * the total includes today's waiting entries, and the Bunny reaction and record-saved event fire only
 * for a server-confirmed save. Outside the provider the original optimistic `add` is used unchanged.
 */
export function useWater() {
  const { user } = useAuth()
  const bus = useBunnyBus()
  const offline = useOptionalOffline()
  const { items, loading, error, reload, add, setItems, date } = useTodayRecords<WaterData>('water')
  const waiting = useMemo(() => (offline ? offline.waiting('water', date) : []), [offline, date])
  // A waiting entry whose clientId already shows in today's list is counted once.
  const total = useMemo(() => {
    const listed = new Set(items.map((r) => r.clientId))
    return sumWater(items) + waiting.reduce((s, e) => s + (listed.has(e.clientId) ? 0 : Number(e.data?.ml) || 0), 0)
  }, [items, waiting])
  const fromProfile = Number(user?.profile?.waterGoalMl)
  const goal = fromProfile > 0 ? fromProfile : DEFAULT_WATER_GOAL_ML

  // When a waiting entry leaves the queue (Replay confirmed or dropped it), reload so a confirmed
  // record replaces it in the total (Requirement 13.3).
  const waitingIds = waiting.map((e) => e.clientId).join(',')
  const prevWaiting = useRef(waitingIds)
  useEffect(() => {
    const before = prevWaiting.current
    prevWaiting.current = waitingIds
    if (!before) return
    const now = new Set(waitingIds ? waitingIds.split(',') : [])
    if (before.split(',').some((id) => !now.has(id))) void reload()
  }, [waitingIds, reload])

  const addMl = useCallback(
    async (ml: number): Promise<RecordView<WaterData> | null> => {
      if (!offline) {
        // The reaction fires before the save; if the save fails, `add` rolls back and
        // shows its error toast, and the reaction simply expires (7.1, 7.8).
        reactToDrink(bus, total, ml, goal)
        return add({ ml })
      }
      // Optimistic row while the request runs; replaced by the saved record or removed otherwise.
      const tempId = `tmp-${newClientId()}`
      setItems((l) => [{ id: tempId, type: 'water', clientId: tempId, date, data: { ml }, createdAt: '', updatedAt: '' }, ...l])
      // 'queued': the waiting entry now carries the amount in `total`; no Bunny reaction or saved event.
      // 'rejected': the provider already showed the Quiet_Error.
      const r = await offline.createOffline<WaterData>('water', date, { ml })
      if (r.kind !== 'saved') {
        setItems((l) => l.filter((x) => x.id !== tempId))
        return null
      }
      setItems((l) => l.map((x) => (x.id === tempId ? r.record : x)))
      emitRecordSaved('water')
      reactToDrink(bus, total, ml, goal)
      return r.record
    },
    [offline, add, setItems, bus, total, goal, date],
  )
  return { total, goal, loading, error, reload, addMl }
}
