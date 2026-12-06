import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useToast } from '../../components/ui/Toast'
import { SAMPLE_CYCLE } from '../../data/sample'
import { useProfile } from '../auth'
import { emitRecordSaved } from '../bunny/activity'
import { pickLine } from '../bunny/lines'
import { useBunnyBus } from '../bunny/reactionBus'
import { addDays, daysBetween, parseISO, todayISO, toISO } from '../dates'
import {
  MAX_PERIOD_SPAN,
  analyse,
  buildCalendar,
  clamp,
  mergeSymptomSelection,
  MAX_CYCLE,
  MIN_CYCLE,
  normalizePeriods,
  predict,
  withProfilePeriod,
  type CycleLogData,
  type CycleLogEntry,
  type PeriodData,
} from '../period'
import { records, type RecordView } from '../records'

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')

type PeriodRec = RecordView<PeriodData>
type LogRec = RecordView<CycleLogData>

export const isEmptyLog = (d: CycleLogData): boolean =>
  d.flow === 'none' && d.symptoms.length === 0 && !d.other?.trim() && !d.notes?.trim() && !d.mood?.trim()

/** Drops empty optional strings so the stored record stays small. */
export function cleanLog(d: CycleLogData): CycleLogData {
  const out: CycleLogData = { flow: d.flow, symptoms: [...new Set(d.symptoms)] }
  if (d.other?.trim()) out.other = d.other.trim()
  if (d.notes?.trim()) out.notes = d.notes.trim()
  if (d.mood?.trim()) out.mood = d.mood.trim()
  return out
}

/**
 * All Period Tracker state and actions. Every write catches its own errors: it shows a toast and returns false,
 * so an offline backend never crashes the page. Loading errors land in `error` for an ErrorState with retry.
 */
export function usePeriodTracker() {
  const toast = useToast()
  const bus = useBunnyBus()
  const { profile, patchProfile } = useProfile()
  const [periodRecs, setPeriodRecs] = useState<PeriodRec[]>([])
  const [logRecs, setLogRecs] = useState<LogRec[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Writes run one at a time so a quick double tap cannot create two records or race the profile PATCH.
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const today = todayISO()

  const reload = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [p, l] = await Promise.all([records.list<PeriodData>('period'), records.list<CycleLogData>('cycle_log')])
      setPeriodRecs(p)
      setLogRecs(l)
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    void reload()
  }, [reload])

  const useLoggedAverage = profile.useLoggedCycleAverage !== false
  const sample = useMemo(() => SAMPLE_CYCLE(), [])
  const profileCycleLength = profile.cycleLength && profile.cycleLength > 0 ? profile.cycleLength : sample.cycleLength
  const profilePeriodLength = profile.periodLength && profile.periodLength > 0 ? profile.periodLength : sample.periodLength

  const periods = useMemo(
    () => withProfilePeriod(periodRecs.map((r) => r.data), profile.lastPeriodStart, profile.lastPeriodEnd),
    [periodRecs, profile.lastPeriodStart, profile.lastPeriodEnd],
  )
  const logs: CycleLogEntry[] = useMemo(
    () =>
      logRecs
        .filter((r) => !!r.date)
        .map((r) => ({
          date: r.date as string,
          flow: r.data.flow ?? 'none',
          symptoms: Array.isArray(r.data.symptoms) ? r.data.symptoms : [],
          other: r.data.other,
          notes: r.data.notes,
          mood: r.data.mood,
        })),
    [logRecs],
  )
  const settings = useMemo(
    () => ({ profileCycleLength, profilePeriodLength, useLoggedAverage }),
    [profileCycleLength, profilePeriodLength, useLoggedAverage],
  )
  const pred = useMemo(() => predict(periods, settings, today), [periods, settings, today])
  const analytics = useMemo(() => analyse(periods, logs, today, profilePeriodLength), [periods, logs, today, profilePeriodLength])
  const calendar = useMemo(() => buildCalendar(periods, logs, pred, today, profilePeriodLength), [periods, logs, pred, today, profilePeriodLength])
  const logByDate = useMemo(() => new Map(logs.map((l) => [l.date, l])), [logs])

  /** Run `fn` after earlier writes. Returns false (after a toast) when it throws. */
  const run = useCallback(
    (fn: () => Promise<void>): Promise<boolean> => {
      const next = chain.current.then(async () => {
        setBusy(true)
        try {
          await fn()
          return true
        } catch (e) {
          toast.show(errMsg(e), 'error')
          return false
        } finally {
          setBusy(false)
        }
      })
      chain.current = next
      return next
    },
    [toast],
  )

  /** Keeps the profile's last period and (when enabled) cycle length in step with the logged periods. */
  const syncProfile = useCallback(
    async (recs: PeriodData[], removedStart?: string) => {
      const ps = normalizePeriods(recs).filter((p) => p.start <= todayISO())
      const patch: Record<string, unknown> = {}
      const profStart = profile.lastPeriodStart === removedStart ? undefined : profile.lastPeriodStart
      const latest = ps[ps.length - 1]
      if (latest && (!profStart || latest.start >= profStart)) {
        if (profile.lastPeriodStart !== latest.start) patch.lastPeriodStart = latest.start
        if ((profile.lastPeriodEnd ?? null) !== (latest.end ?? null)) patch.lastPeriodEnd = latest.end ?? null
      } else if (!latest && removedStart && profile.lastPeriodStart === removedStart) {
        patch.lastPeriodStart = null
        patch.lastPeriodEnd = null
      }
      if (useLoggedAverage) {
        const a = analyse(withProfilePeriod(ps, patch.lastPeriodStart === null ? undefined : profStart), [], '9999-12-31')
        if (a.avgCycle !== null) {
          const len = clamp(a.avgCycle, MIN_CYCLE, MAX_CYCLE)
          if (len !== profile.cycleLength) patch.cycleLength = len
        }
      }
      if (Object.keys(patch).length) await patchProfile(patch)
    },
    [profile.lastPeriodStart, profile.lastPeriodEnd, profile.cycleLength, useLoggedAverage, patchProfile],
  )

  /** "Period started" on `date` (default today). Resolves true on success. */
  const startPeriod = useCallback(
    (date: string = todayISO()): Promise<boolean> =>
      run(async () => {
        if (date > todayISO()) throw new Error('A period start cannot be in the future')
        const covering = periods.find((p) => p.start <= date && (p.end ?? toISO(addDays(parseISO(p.start), (pred?.periodLength ?? profilePeriodLength) - 1))) >= date)
        if (covering) throw new Error('That day is already inside a logged period')
        const saved = await records.create<PeriodData>('period', { clientId: `period-${date}`, date, data: { start: date } })
        const nextRecs = [...periodRecs.filter((r) => r.id !== saved.id), saved]
        setPeriodRecs(nextRecs)
        emitRecordSaved('period')
        try {
          await syncProfile(nextRecs.map((r) => r.data))
        } catch (e) {
          toast.show(`Period saved, but your profile could not be updated: ${errMsg(e)}`, 'error')
        }
        bus.react('periodSupport', { durationMs: 4000, line: pickLine('periodSupport') })
      }),
    [run, periods, pred, profilePeriodLength, periodRecs, syncProfile, bus, toast],
  )

  /** "Period ended" on `date`: closes the newest open period that started within 15 days before it. */
  const endPeriod = useCallback(
    (date: string = todayISO()): Promise<boolean> =>
      run(async () => {
        if (date > todayISO()) throw new Error('A period end cannot be in the future')
        const open = [...periodRecs]
          .filter((r) => !r.data.end && r.data.start <= date && daysBetween(parseISO(r.data.start), parseISO(date)) < MAX_PERIOD_SPAN)
          .sort((a, b) => b.data.start.localeCompare(a.data.start))[0]
        if (!open) throw new Error('Log when your period started first, then you can mark it as ended')
        const saved = await records.update<PeriodData>('period', open.id, { date: open.data.start, data: { start: open.data.start, end: date } })
        const nextRecs = periodRecs.map((r) => (r.id === saved.id ? saved : r))
        setPeriodRecs(nextRecs)
        emitRecordSaved('period')
        try {
          await syncProfile(nextRecs.map((r) => r.data))
        } catch (e) {
          toast.show(`Period saved, but your profile could not be updated: ${errMsg(e)}`, 'error')
        }
      }),
    [run, periodRecs, syncProfile, toast],
  )

  const removePeriod = useCallback(
    (id: string): Promise<boolean> =>
      run(async () => {
        const rec = periodRecs.find((r) => r.id === id)
        if (!rec) return
        await records.remove('period', id)
        const nextRecs = periodRecs.filter((r) => r.id !== id)
        setPeriodRecs(nextRecs)
        emitRecordSaved('period')
        try {
          await syncProfile(nextRecs.map((r) => r.data), rec.data.start)
        } catch (e) {
          toast.show(`Period removed, but your profile could not be updated: ${errMsg(e)}`, 'error')
        }
      }),
    [run, periodRecs, syncProfile, toast],
  )

  /** Create, update or (when the log is empty) delete the cycle_log of `date`, then mirror it into the 'symptom' record. */
  const saveLog = useCallback(
    (date: string, data: CycleLogData): Promise<boolean> =>
      run(async () => {
        if (date > todayISO()) throw new Error('You can only log today or earlier days')
        const clean = cleanLog(data)
        const existing = logRecs.find((r) => r.date === date)
        if (isEmptyLog(clean)) {
          if (existing) {
            await records.remove('cycle_log', existing.id)
            setLogRecs((l) => l.filter((r) => r.id !== existing.id))
          }
        } else if (existing) {
          const saved = await records.update<CycleLogData>('cycle_log', existing.id, { date, data: clean })
          setLogRecs((l) => l.map((r) => (r.id === saved.id ? saved : r)))
        } else {
          const saved = await records.create<CycleLogData>('cycle_log', { clientId: `cycle_log-${date}`, date, data: clean })
          setLogRecs((l) => [saved, ...l.filter((r) => r.id !== saved.id)])
        }
        emitRecordSaved('cycle_log')
        await mirrorSymptoms(date, clean)
      }),
    [run, logRecs],
  )

  const setUseLoggedAverage = useCallback(
    async (on: boolean) => {
      try {
        await patchProfile({ useLoggedCycleAverage: on })
      } catch (e) {
        toast.show(errMsg(e), 'error')
      }
    },
    [patchProfile, toast],
  )

  return {
    loading,
    error,
    reload,
    busy,
    today,
    periods,
    periodRecs,
    logs,
    logByDate,
    pred,
    analytics,
    calendar,
    settings,
    useLoggedAverage,
    hasPeriod: periods.length > 0,
    startPeriod,
    endPeriod,
    removePeriod,
    saveLog,
    setUseLoggedAverage,
  }
}

/**
 * Keeps the day's 'symptom' record in step so the Unlock_Engine (Period_Days_Logged) and the Health chips see it.
 * Chip ids owned by the Health page (energy, skin, temp) stay untouched.
 */
export async function mirrorSymptoms(date: string, log: CycleLogData): Promise<void> {
  const found = await records.list<{ selected?: string[] }>('symptom', { from: date, to: date })
  const rec = found[0]
  const before = Array.isArray(rec?.data.selected) ? rec.data.selected : []
  const next = mergeSymptomSelection(before, log)
  if (rec) {
    if (JSON.stringify(next) === JSON.stringify(before)) return
    await records.update('symptom', rec.id, { date, data: { ...rec.data, selected: next } })
  } else if (next.length > 0) {
    await records.create('symptom', { clientId: `symptom-${date}`, date, data: { selected: next } })
  } else {
    return
  }
  emitRecordSaved('symptom')
}

/**
 * Writes the cycle_log of one day (create, update or delete when empty) and mirrors it into the 'symptom' record.
 * Standalone (no hook state) so other features, such as the Phase 6B Voice Diary, can reuse it. Throws on failure.
 */
export async function writeCycleLogDay(date: string, data: CycleLogData): Promise<void> {
  if (date > todayISO()) throw new Error('You can only log today or earlier days')
  const clean = cleanLog(data)
  const existing = (await records.list<CycleLogData>('cycle_log', { from: date, to: date }))[0]
  if (isEmptyLog(clean)) {
    if (existing) await records.remove('cycle_log', existing.id)
  } else if (existing) {
    await records.update<CycleLogData>('cycle_log', existing.id, { date, data: clean })
  } else {
    await records.create<CycleLogData>('cycle_log', { clientId: `cycle_log-${date}`, date, data: clean })
  }
  emitRecordSaved('cycle_log')
  await mirrorSymptoms(date, clean)
}
