/**
 * Daily_Check_In state for one Local_Day (Requirement 11). Reuses the existing `wellness_log` record,
 * the hub check-in's per-day client id `wellness_log-<date>` and `cleanWellness`, so a Buddy check-in
 * and a PCOS or Fatty Liver hub check-in on the same day converge on one record.
 * Uses `records` directly so a failed save keeps the entered values for `retry` instead of toasting.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { emitRecordSaved } from '../bunny/activity'
import { pickLine } from '../bunny/lines'
import { useBunnyBus } from '../bunny/reactionBus'
import { todayISO } from '../dates'
import { ISO_DATE } from '../profile'
import { records, type RecordView } from '../records'
import { cleanWellness, isEmptyWellness, type WellnessData } from '../wellness'

export const WELLNESS_LOG = 'wellness_log'

/** The existing per-day idempotency key shared with `useWellnessHub.saveCheckIn`. */
export const wellnessClientId = (date: string): string => `${WELLNESS_LOG}-${date}`

export const CHECK_IN_ERRORS = Object.freeze({
  load: 'We could not load your check-in. Try again.',
  save: 'We could not save your check-in. Your answers are still here. Try again.',
  empty: 'Add at least one answer before saving.',
})

/** The hub check-in's gentle reaction state; the line comes from the fixed Bunny lines. */
export const CHECK_IN_REACTION = 'motivational' as const

type Row = RecordView<WellnessData>

export interface UseDailyCheckInResult {
  /** Selected Local_Day (ISO). */
  date: string
  today: string
  /** Ignores anything that is not an ISO date. Switching day drops an unsaved failed draft. */
  setDate(date: string): void
  /** The selected day's stored record, or null when there is none (or it has not loaded). */
  record: Row | null
  /** The selected day's cleaned check-in, or null when there is none. */
  value: WellnessData | null
  /** True when the selected day has a non-empty check-in. */
  saved: boolean
  /** True when today has a non-empty check-in (whatever day is selected). */
  savedToday: boolean
  loading: boolean
  error: string | null
  reload(): Promise<void>
  saving: boolean
  saveError: string | null
  /** The entered values of a failed save for the selected day; kept until a save succeeds. */
  draft: WellnessData | null
  canRetry: boolean
  /**
   * Saves the whole day's check-in as `cleanWellness(draft)`. Start the draft from `value` so fields
   * written by a hub check-in are kept. Resolves true on success.
   */
  save(draft: WellnessData): Promise<boolean>
  /** Re-sends the last failed draft with the same day and client id. */
  retry(): Promise<boolean>
}

interface Pending {
  date: string
  draft: WellnessData
}

/** Key-order-independent JSON, used to check the stored data equals what was written. */
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : x,
  )

/** The day's record: the one with the per-day key first, else the first dated that day. */
const pickDay = (list: unknown, date: string): Row | null => {
  if (!Array.isArray(list)) return null
  const rows = (list as Row[]).filter((r) => r && r.date === date)
  return rows.find((r) => r.clientId === wellnessClientId(date)) ?? rows[0] ?? null
}

const hasCheckIn = (row: Row | null | undefined): boolean =>
  !!row && !isEmptyWellness(row.data && typeof row.data === 'object' ? row.data : {})

/** State mirrored in a ref so async callbacks read the latest value; no setState after unmount. */
function useSynced<T>(initial: T, mounted: { current: boolean }) {
  const [state, setState] = useState<T>(initial)
  const ref = useRef<T>(initial)
  const set = useCallback((next: T) => {
    ref.current = next
    if (mounted.current) setState(next)
  }, [mounted])
  return [state, ref, set] as const
}

export function useDailyCheckIn(options: { initialDate?: string } = {}): UseDailyCheckInResult {
  const bus = useBunnyBus()
  const today = todayISO()
  const mounted = useRef(false)
  const loadVersion = useRef(0)
  const writeVersion = useRef(0)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      loadVersion.current += 1
    }
  }, [])

  const start = options.initialDate && ISO_DATE.test(options.initialDate) ? options.initialDate : today
  const [date, dateRef, setDateState] = useSynced(start, mounted)
  /** Loaded days: a record, null for "no record", absent for "not loaded". */
  const [days, daysRef, setDays] = useSynced<Record<string, Row | null>>({}, mounted)
  const [loading, , setLoading] = useSynced(true, mounted)
  const [error, , setError] = useSynced<string | null>(null, mounted)
  const [saving, savingRef, setSaving] = useSynced(false, mounted)
  const [saveError, , setSaveError] = useSynced<string | null>(null, mounted)
  const [pending, pendingRef, setPending] = useSynced<Pending | null>(null, mounted)

  const reload = useCallback(async (): Promise<void> => {
    const version = ++loadVersion.current
    const writes = writeVersion.current
    const wanted = date === today ? [date] : [date, today]
    setLoading(true)
    setError(null)
    const results = await Promise.allSettled(wanted.map((d) => records.list<WellnessData>(WELLNESS_LOG, { from: d, to: d })))
    if (loadVersion.current !== version) return
    const next = { ...daysRef.current }
    results.forEach((r, i) => {
      const d = wanted[i]
      // A list that started before a save must not overwrite the saved record.
      if (r.status !== 'fulfilled' || (writeVersion.current !== writes && next[d] !== undefined)) return
      next[d] = pickDay(r.value, d)
    })
    setDays(next)
    setLoading(false)
    // Today's extra read only feeds `savedToday`; the selected day drives the error.
    setError(results[0].status === 'rejected' ? CHECK_IN_ERRORS.load : null)
  }, [date, today, daysRef, setDays, setError, setLoading])

  useEffect(() => {
    void reload()
  }, [reload])

  const persist = useCallback(async (p: Pending): Promise<boolean> => {
    const clean = cleanWellness(p.draft)
    if (isEmptyWellness(clean)) {
      setSaveError(CHECK_IN_ERRORS.empty)
      setPending(null)
      return false
    }
    setPending(p)
    setSaving(true)
    setSaveError(null)
    try {
      const existing = daysRef.current[p.date] ?? null
      let saved = existing
        ? await records.update<WellnessData>(WELLNESS_LOG, existing.id, { date: p.date, data: clean })
        : await records.create<WellnessData>(WELLNESS_LOG, { clientId: wellnessClientId(p.date), date: p.date, data: clean })
      // A hub check-in or another device may already have created the day's record; store our values on it.
      if (!existing && canon(saved.data) !== canon(clean)) {
        saved = await records.update<WellnessData>(WELLNESS_LOG, saved.id, { date: p.date, data: clean })
      }
      writeVersion.current += 1
      setDays({ ...daysRef.current, [p.date]: saved })
      if (pendingRef.current === p) setPending(null)
      emitRecordSaved(WELLNESS_LOG)
      bus.react(CHECK_IN_REACTION, { line: pickLine(CHECK_IN_REACTION) })
      return true
    } catch {
      // Keep the entered values for retry; no success reaction.
      setSaveError(CHECK_IN_ERRORS.save)
      return false
    } finally {
      setSaving(false)
    }
  }, [bus, daysRef, pendingRef, setDays, setPending, setSaveError, setSaving])

  const save = useCallback(async (draft: WellnessData): Promise<boolean> => {
    if (savingRef.current) return false
    return persist({ date: dateRef.current, draft: draft && typeof draft === 'object' ? draft : {} })
  }, [dateRef, persist, savingRef])

  const retry = useCallback(async (): Promise<boolean> => {
    const p = pendingRef.current
    if (!p || savingRef.current) return false
    return persist(p)
  }, [pendingRef, persist, savingRef])

  const setDate = useCallback((next: string) => {
    if (typeof next !== 'string' || !ISO_DATE.test(next) || next === dateRef.current || savingRef.current) return
    setPending(null)
    setSaveError(null)
    setDateState(next)
  }, [dateRef, savingRef, setDateState, setPending, setSaveError])

  const record = days[date] ?? null
  const value = useMemo(() => (record ? cleanWellness(record.data ?? {}) : null), [record])
  const draft = pending && pending.date === date ? pending.draft : null
  return {
    date,
    today,
    setDate,
    record,
    value,
    saved: hasCheckIn(record),
    savedToday: hasCheckIn(days[today]),
    loading,
    error,
    reload,
    saving,
    saveError,
    draft,
    canRetry: !saving && draft !== null && saveError === CHECK_IN_ERRORS.save,
    save,
    retry,
  }
}
