/**
 * One number per day for sleep, steps and active minutes. Preference per metric and day:
 *   sleep:  sleep_log, else the check-in's sleepHours
 *   steps:  steps_log, else the check-in's steps
 *   active: sum of that day's activity_log, else the check-in's exerciseMin
 * A day's value always comes from exactly one source, so nothing is counted twice.
 * Exports: DailyPoint, DailySources, buildDaily, overlayEntries, activityEntries, avgOf, useDailySources.
 */
import { addDays, parseISO, toISO } from './dates'
import { records } from './records'
import type { ActivityData, StepsData } from './fitness'
import type { SleepData } from './sleep'
import type { WellnessEntry } from './wellness'
import { useEffect, useMemo, useState } from 'react'

export interface DailyPoint {
  date: string
  sleepHours: number | null
  steps: number | null
  activeMin: number | null
}
export interface DailySources {
  sleep: readonly { date: string; durationMin: number }[]
  steps: readonly { date: string; steps: number }[]
  activities: readonly { date: string; durationMin: number }[]
}
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function buildDaily(days: readonly string[], wellness: readonly WellnessEntry[], src: DailySources): DailyPoint[] {
  const w = new Map(wellness.map((e) => [e.date, e]))
  const sleep = new Map(src.sleep.map((s) => [s.date, s.durationMin]))
  const steps = new Map(src.steps.map((s) => [s.date, s.steps]))
  const active = new Map<string, number>()
  for (const a of src.activities) active.set(a.date, (active.get(a.date) ?? 0) + a.durationMin)
  return days.map((date) => {
    const e = w.get(date)
    const mins = sleep.get(date)
    return {
      date,
      sleepHours: mins !== undefined ? mins / 60 : num(e?.sleepHours),
      steps: steps.get(date) ?? num(e?.steps),
      activeMin: active.get(date) ?? num(e?.exerciseMin),
    }
  })
}
/** Check-in entries with sleep, steps and exercise taken from the preferred source. Days without a check-in are not added. */
export function overlayEntries(entries: readonly WellnessEntry[], points: readonly DailyPoint[]): WellnessEntry[] {
  const by = new Map(points.map((p) => [p.date, p]))
  return entries.map((e) => {
    const p = by.get(e.date)
    if (!p) return e
    const out: WellnessEntry = { ...e }
    if (p.sleepHours !== null) out.sleepHours = Math.round(p.sleepHours * 100) / 100
    if (p.steps !== null) out.steps = p.steps
    if (p.activeMin !== null) out.exerciseMin = p.activeMin
    return out
  })
}
/** Like overlayEntries, but also adds a stripped-down entry for days that only have sleep, steps or activity logs. For charts and averages only. */
export function activityEntries(entries: readonly WellnessEntry[], points: readonly DailyPoint[]): WellnessEntry[] {
  const have = new Set(entries.map((e) => e.date))
  const extra: WellnessEntry[] = points
    .filter((p) => !have.has(p.date) && (p.sleepHours !== null || p.steps !== null || p.activeMin !== null))
    .map((p) => ({
      date: p.date,
      ...(p.sleepHours !== null ? { sleepHours: Math.round(p.sleepHours * 100) / 100 } : {}),
      ...(p.steps !== null ? { steps: p.steps } : {}),
      ...(p.activeMin !== null ? { exerciseMin: p.activeMin } : {}),
    }))
  return [...overlayEntries(entries, points), ...extra]
}
export const avgOf = (xs: readonly (number | null)[]): number | null => {
  const v = xs.filter((x): x is number => x !== null)
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
}

/** Loads the three logs for the `n` days ending `today`. A failed load just means "no data" (the pages that own these logs show their own errors). */
export function useDailySources(today: string, n: number): { sources: DailySources; loading: boolean } {
  const from = useMemo(() => toISO(addDays(parseISO(today), -(n - 1))), [today, n])
  const [sources, setSources] = useState<DailySources>({ sleep: [], steps: [], activities: [] })
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let alive = true
    const q = { from, to: today }
    Promise.all([
      records.list<SleepData>('sleep_log', q).catch(() => []),
      records.list<StepsData>('steps_log', q).catch(() => []),
      records.list<ActivityData>('activity_log', q).catch(() => []),
    ]).then(([s, st, a]) => {
      if (!alive) return
      setSources({
        sleep: s.filter((r) => !!r.date && typeof r.data.durationMin === 'number').map((r) => ({ date: r.date as string, durationMin: r.data.durationMin })),
        steps: st.filter((r) => !!r.date && typeof r.data.steps === 'number').map((r) => ({ date: r.date as string, steps: r.data.steps })),
        activities: a.filter((r) => !!r.date && typeof r.data.durationMin === 'number').map((r) => ({ date: r.date as string, durationMin: r.data.durationMin })),
      })
      setLoading(false)
    })
    return () => {
      alive = false
    }
  }, [from, today])
  return { sources, loading }
}
