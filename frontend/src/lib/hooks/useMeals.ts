import { useCallback, useMemo, useState } from 'react'
import { useProfile } from '../auth'
import { emitRecordSaved } from '../bunny/activity'
import { addDays, parseISO, todayISO, toISO } from '../dates'
import { pickLine } from '../bunny/lines'
import { useBunnyBus } from '../bunny/reactionBus'
import { dailyTotals, mealFromDraft, parseMeal, targetsFor, type DatedMeal, type MealData, type MealDraft } from '../nutrition'
import { useOptionalOffline } from '../offline/OfflineProvider'
import type { QueuedSave } from '../offline/offlineCreate'
import type { RecordView } from '../records'
import { useRecordSet } from './useRecordSet'

export interface MealRecord extends DatedMeal {
  id: string
  /** The record's clientId; lets the Meal Diary hide a waiting entry once its confirmed record is loaded. */
  clientId?: string | null
  date: string | null
  data: MealData
  createdAt: string
}

/** How far back the diary keeps data loaded for history, the weekly chart and quick-add (days before today). */
export const HISTORY_DAYS = 13

/**
 * Meal records from `HISTORY_DAYS` before today up to today, widened to include `selected` when it lies outside.
 * Records that cannot be read as a meal are dropped. Writes never throw (a toast shows; the call resolves to null or false).
 * New meals go through the offline path when an OfflineProvider is present (meal data holds no photo or attachment;
 * the food scan photo is only sent to the scan endpoint). Edits and deletes stay online-only.
 */
export function useMeals(selected: string = todayISO()) {
  const bus = useBunnyBus()
  const offline = useOptionalOffline()
  const { profile } = useProfile()
  const today = todayISO()
  const floor = toISO(addDays(parseISO(today), -HISTORY_DAYS))
  const from = selected < floor ? selected : floor
  const to = selected > today ? selected : today
  const set = useRecordSet<MealData>('meal', { from, to })
  // Records saved through the offline path; useRecordSet does not see them, so they are merged in front (deduped by id).
  const [savedOffline, setSavedOffline] = useState<RecordView<MealData>[]>([])
  const items = useMemo(() => {
    if (savedOffline.length === 0) return set.items
    const ids = new Set(set.items.map((r) => r.id))
    return [...savedOffline.filter((r) => !ids.has(r.id)), ...set.items]
  }, [savedOffline, set.items])
  const meals = useMemo<MealRecord[]>(
    () =>
      items.flatMap((r: RecordView<MealData>) => {
        const data = parseMeal(r.data)
        return data ? [{ id: r.id, clientId: r.clientId ?? null, date: r.date, data, createdAt: r.createdAt }] : []
      }),
    [items],
  )
  const byDate = useMemo(() => dailyTotals(meals), [meals])
  const targets = useMemo(() => targetsFor(profile.calorieTargetKcal), [profile.calorieTargetKcal])
  const { create: rawCreate, update: rawUpdate, remove: rawRemove } = set
  /** Saves a draft as a new meal record on `draft.date` (default: the selected day). */
  const log = useCallback(
    async (draft: MealDraft, date: string = draft.date ?? selected): Promise<RecordView<MealData> | QueuedSave | null> => {
      if (!offline) {
        bus.react('eating', { line: pickLine('eating') })
        return rawCreate(date, mealFromDraft(draft))
      }
      // 'queued' is stored on the device (no server record, no success or Bunny event) and resolves to a QueuedSave.
      // 'rejected' is toasted by the provider and resolves to null so callers keep the entered values.
      const r = await offline.createOffline<MealData>('meal', date, mealFromDraft(draft))
      if (r.kind === 'queued') return { queued: true, clientId: r.clientId }
      if (r.kind !== 'saved') return null
      setSavedOffline((l) => [r.record, ...l.filter((x) => x.id !== r.record.id)])
      emitRecordSaved('meal')
      bus.react('eating', { line: pickLine('eating') })
      return r.record
    },
    [offline, bus, rawCreate, selected],
  )
  const save = useCallback(
    async (id: string, date: string, draft: MealDraft) => {
      const saved = await rawUpdate(id, date, mealFromDraft(draft))
      if (saved) setSavedOffline((l) => (l.some((r) => r.id === id) ? l.map((r) => (r.id === id ? saved : r)) : l))
      return saved
    },
    [rawUpdate],
  )
  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      const ok = await rawRemove(id)
      if (ok) setSavedOffline((l) => l.filter((r) => r.id !== id))
      return ok
    },
    [rawRemove],
  )
  return { meals, byDate, targets, loading: set.loading, error: set.error, reload: set.reload, log, save, remove, today, from, to }
}
