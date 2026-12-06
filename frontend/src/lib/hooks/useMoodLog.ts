import { useCallback, useMemo, useState } from 'react'
import { emitRecordSaved } from '../bunny/activity'
import { useBunnyBus } from '../bunny/reactionBus'
import { todayISO } from '../dates'
import { cleanMood, moodReaction, sortEntries, type MoodData, type MoodEntry } from '../mood'
import { useOptionalOffline } from '../offline/OfflineProvider'
import type { QueuedSave } from '../offline/offlineCreate'
import { records, type RecordView } from '../records'
import { useRecordSet } from './useRecordSet'

/**
 * mood_log records of a date range, oldest first, with add / update / remove. Writes never throw (a toast shows).
 * Returns { entries, todayEntries, loading, error, reload, add(date, data), update(id, date, data), remove(id) }.
 * `add` also makes the bunny react to the mood. Phase 6B can call `add` with `source: 'voice'`.
 *
 * Phase 10 (Requirements 12.1-12.3, 12.6): inside OfflineProvider, new creates go through `createOffline`.
 * 'saved' behaves like an online save; 'queued' resolves to a QueuedSave with no Bunny reaction or saved event
 * (the entry is stored on the device and shows as waiting); 'rejected' resolves to null and the provider has
 * already shown the Quiet_Error, so the caller keeps its values.
 * Outside the provider (isolated hook tests) the online `useRecordSet` create is used. Edits and deletes
 * stay online-only. The Voice Diary's `saveMoodLog` (lib/mood.ts) is a separate, online-only path.
 * Also returns `clientIds` (of the listed records) and `syncConfirmed()`, a quiet re-read the Mood Journal runs
 * when waiting entries leave the queue so the confirmed records replace them (Requirement 13.3).
 */
export function useMoodLog(range: { from?: string; to?: string } = {}) {
  const bus = useBunnyBus()
  const offline = useOptionalOffline()
  const set = useRecordSet<MoodData>('mood_log', range)
  const { from, to } = range
  // Records saved through the offline path, or picked up by `syncConfirmed`, which bypass useRecordSet's own list update.
  const [added, setAdded] = useState<RecordView<MoodData>[]>([])
  const items = useMemo(() => {
    const ids = new Set(set.items.map((r) => r.id))
    const extra = added.filter((r) => !ids.has(r.id))
    return extra.length ? [...extra, ...set.items] : set.items
  }, [added, set.items])
  /** clientIds of the listed records, so a waiting entry whose record is already shown can be hidden. */
  const clientIds = useMemo(() => new Set(items.map((r) => r.clientId).filter((c): c is string => !!c)), [items])
  /**
   * Re-reads the range after Replay confirms queued entries (Requirement 13.3) and merges the result in place.
   * Unlike `reload` it never sets loading or error, so the page keeps its content and form values; a failed read is ignored.
   */
  const syncConfirmed = useCallback(async () => {
    try {
      const fresh = await records.list<MoodData>('mood_log', { from, to })
      setAdded((l) => {
        const ids = new Set(fresh.map((r) => r.id))
        return [...fresh, ...l.filter((r) => !ids.has(r.id))]
      })
    } catch {
      // Keep what is shown; the next load picks the record up.
    }
  }, [from, to])
  const entries: MoodEntry[] = useMemo(
    () => sortEntries(items.filter((r) => !!r.date && !!r.data.mood).map((r) => ({ ...r.data, id: r.id, date: r.date as string, createdAt: r.createdAt || undefined }))),
    [items],
  )
  const { create, update, remove } = set
  const createOffline = offline?.createOffline
  const add = useCallback(
    async (date: string, data: Partial<MoodData>): Promise<RecordView<MoodData> | QueuedSave | null> => {
      const clean = cleanMood(data)
      if (!clean) return null
      let saved: RecordView<MoodData> | null
      if (createOffline) {
        const result = await createOffline<MoodData>('mood_log', date, clean)
        if (result.kind === 'queued') return { queued: true, clientId: result.clientId }
        if (result.kind !== 'saved') return null
        saved = result.record
        const record = saved
        setAdded((l) => [record, ...l.filter((r) => r.id !== record.id)])
        emitRecordSaved('mood_log')
      } else {
        saved = await create(date, clean)
      }
      if (saved) {
        const r = moodReaction(clean.mood)
        if (r) bus.react(r.state, { line: r.line, durationMs: 4000 })
      }
      return saved
    },
    [createOffline, create, bus],
  )
  const edit = useCallback(
    async (id: string, date: string, data: Partial<MoodData>) => {
      const clean = cleanMood(data)
      if (!clean) return null
      const saved = await update(id, date, clean)
      if (saved) setAdded((l) => l.map((r) => (r.id === id ? saved : r)))
      return saved
    },
    [update],
  )
  const drop = useCallback(
    async (id: string) => {
      const ok = await remove(id)
      if (ok) setAdded((l) => l.filter((r) => r.id !== id))
      return ok
    },
    [remove],
  )
  const today = todayISO()
  const todayEntries = useMemo(() => entries.filter((e) => e.date === today), [entries, today])
  return { entries, todayEntries, clientIds, loading: set.loading, error: set.error, reload: set.reload, syncConfirmed, add, update: edit, remove: drop }
}
