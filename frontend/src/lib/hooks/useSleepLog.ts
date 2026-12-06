import { useCallback, useMemo } from 'react'
import { addDays, parseISO, toISO } from '../dates'
import { useBunnyBus } from '../bunny/reactionBus'
import { useProfile } from '../auth'
import type { BedtimeReminder } from '../profile'
import { DEFAULT_BEDTIME_REMINDER, DEFAULT_SLEEP_GOAL_MIN, validGoal, isHHMM, prepareSleep, sleepClientId, sleepReaction, type SleepData, type SleepEntry, type SleepForm } from '../sleep'
import { useToast } from '../../components/ui/Toast'
import { useRecordSet } from './useRecordSet'

export const SLEEP_HISTORY_DAYS = 60

/**
 * sleep_log of the last 60 days, newest last. Returns { entries, loading, error, reload, save(date, form), remove(id), goalMin, reminder, saveGoal(min), saveReminder(r) }.
 * `save` makes or updates the night of one wake date. `saveGoal` / `saveReminder` PATCH the profile. All resolve true on success.
 */
export function useSleepLog(today: string) {
  const bus = useBunnyBus()
  const { profile, patchProfile } = useProfile()
  const toast = useToast()
  const from = useMemo(() => toISO(addDays(parseISO(today), -(SLEEP_HISTORY_DAYS - 1))), [today])
  const set = useRecordSet<SleepData>('sleep_log', { from, to: today })
  const entries: SleepEntry[] = useMemo(
    () =>
      set.items
        .filter((r) => !!r.date && typeof r.data.durationMin === 'number')
        .map((r) => ({ ...r.data, id: r.id, date: r.date as string }))
        .sort((a, b) => a.date.localeCompare(b.date)),
    [set.items],
  )
  const { items, create, update, remove } = set
  const save = useCallback(
    async (date: string, form: SleepForm): Promise<boolean> => {
      const prepared = prepareSleep(form)
      if ('error' in prepared) {
        toast.show(prepared.error, 'error')
        return false
      }
      const existing = items.find((r) => r.date === date)
      let saved = existing ? await update(existing.id, date, prepared.data) : await create(date, prepared.data, sleepClientId(date))
      if (saved && !existing && JSON.stringify(saved.data) !== JSON.stringify(prepared.data)) saved = await update(saved.id, date, prepared.data)
      if (!saved) return false
      const r = sleepReaction(prepared.data.quality)
      if (r) bus.react(r.state, { line: r.line, durationMs: 4000 })
      return true
    },
    [items, create, update, bus, toast],
  )
  const goalMin = profile.sleepGoalMin ?? DEFAULT_SLEEP_GOAL_MIN
  const reminder: BedtimeReminder = profile.bedtimeReminder ?? DEFAULT_BEDTIME_REMINDER
  const patch = useCallback(
    async (partial: Record<string, unknown>): Promise<boolean> => {
      try {
        await patchProfile(partial)
        return true
      } catch (e) {
        toast.show(e instanceof Error ? e.message : 'Could not save', 'error')
        return false
      }
    },
    [patchProfile, toast],
  )
  const saveGoal = useCallback(
    async (min: number): Promise<boolean> => {
      if (!validGoal(min)) {
        toast.show('Sleep goal must be between 4 and 12 hours', 'error')
        return false
      }
      return patch({ sleepGoalMin: min })
    },
    [patch, toast],
  )
  const saveReminder = useCallback(
    async (r: BedtimeReminder): Promise<boolean> => {
      if (!isHHMM(r.time) || !Number.isInteger(r.minutesBefore) || r.minutesBefore < 0 || r.minutesBefore > 120) {
        toast.show('Check the reminder time', 'error')
        return false
      }
      return patch({ bedtimeReminder: { enabled: !!r.enabled, time: r.time, minutesBefore: r.minutesBefore } })
    },
    [patch, toast],
  )
  return { entries, loading: set.loading, error: set.error, reload: set.reload, save, remove, goalMin, reminder, saveGoal, saveReminder }
}
