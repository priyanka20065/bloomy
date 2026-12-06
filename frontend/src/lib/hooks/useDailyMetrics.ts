import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { buildDaily, type DailyPoint, type DailySources } from '../daily'
import { addDays, daysBetween, parseISO, toISO } from '../dates'
import type { ActivityData, StepsData } from '../fitness'
import { records } from '../records'
import type { SleepData } from '../sleep'
import type { WellnessData, WellnessEntry } from '../wellness'

const EMPTY: DailySources = { sleep: [], steps: [], activities: [] }
const MAX_DAYS = 400

/** Inclusive list of ISO days from..to (empty for a bad or reversed range, capped at MAX_DAYS). */
export function daysIn(from: string, to: string): string[] {
  const a = parseISO(from)
  const n = daysBetween(a, parseISO(to)) + 1
  if (!Number.isFinite(n) || n < 1) return []
  return Array.from({ length: Math.min(n, MAX_DAYS) }, (_, i) => toISO(addDays(a, i)))
}

export interface DailyMetrics {
  /** One point per day of the window, oldest first. Sleep, steps and active minutes come from exactly one source each. */
  points: DailyPoint[]
  byDate: ReadonlyMap<string, DailyPoint>
  /** The dedicated logs, so a caller can rebuild points against its own (fresher) check-ins with buildDaily. */
  sources: DailySources
  wellness: WellnessEntry[]
  /** Quality (1-5) of the night's sleep_log record, by wake date. */
  sleepQuality: ReadonlyMap<string, number>
  days: string[]
  loading: boolean
  error: string | null
  reload: () => Promise<void>
}

/**
 * Daily sleep, steps and active minutes for a window, preferring sleep_log / steps_log / activity_log over the
 * check-in (see lib/daily.ts). Never throws: a failed log counts as "no data" and sets `error`.
 */
export function useDailyMetrics(range: { from: string; to: string }): DailyMetrics {
  const { from, to } = range
  const [state, setState] = useState<{ sources: DailySources; wellness: WellnessEntry[]; quality: Map<string, number> }>({ sources: EMPTY, wellness: [], quality: new Map() })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const reload = useCallback(async () => {
    setLoading(true)
    let failed = false
    const q = { from, to }
    const safe = async <T,>(type: string): Promise<{ date: string | null; data: T }[]> => {
      try {
        return await records.list<T>(type, q)
      } catch {
        failed = true
        return []
      }
    }
    const [s, st, a, w] = await Promise.all([
      safe<SleepData>('sleep_log'),
      safe<StepsData>('steps_log'),
      safe<ActivityData>('activity_log'),
      safe<WellnessData>('wellness_log'),
    ])
    if (!alive.current) return
    const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
    const sleepRows = s.filter((r) => !!r.date && num(r.data?.durationMin))
    setState({
      sources: {
        sleep: sleepRows.map((r) => ({ date: r.date as string, durationMin: r.data.durationMin })),
        steps: st.filter((r) => !!r.date && num(r.data?.steps)).map((r) => ({ date: r.date as string, steps: r.data.steps })),
        activities: a.filter((r) => !!r.date && num(r.data?.durationMin)).map((r) => ({ date: r.date as string, durationMin: r.data.durationMin })),
      },
      wellness: w.filter((r) => !!r.date && r.data).map((r) => ({ ...r.data, date: r.date as string })),
      quality: new Map(sleepRows.filter((r) => num(r.data.quality)).map((r) => [r.date as string, r.data.quality as number])),
    })
    setError(failed ? 'Some of your sleep, steps or activity logs could not be loaded.' : null)
    setLoading(false)
  }, [from, to])
  useEffect(() => {
    void reload()
  }, [reload])
  const days = useMemo(() => daysIn(from, to), [from, to])
  const points = useMemo(() => buildDaily(days, state.wellness, state.sources), [days, state.wellness, state.sources])
  const byDate = useMemo(() => new Map(points.map((p) => [p.date, p])), [points])
  return { points, byDate, sources: state.sources, wellness: state.wellness, sleepQuality: state.quality, days, loading, error, reload }
}
