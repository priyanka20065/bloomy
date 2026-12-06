import { useCallback, useEffect, useMemo, useState } from 'react'
import { useProfile } from '../auth'
import { pickLine } from '../bunny/lines'
import { useBunnyBus } from '../bunny/reactionBus'
import { addDays, parseISO, todayISO, toISO } from '../dates'
import { analyse, withProfilePeriod, type Analytics, type PeriodData } from '../period'
import { records } from '../records'
import {
  checkInStreak,
  cleanWellness,
  forHub,
  groupLabs,
  insights,
  isEmptyWellness,
  recommendations,
  splitAppointments,
  weeklySummary,
  weightSummary,
  windowDays,
  type AppointmentData,
  type AppointmentEntry,
  type Hub,
  type LabData,
  type LabEntry,
  type WellnessData,
  type WellnessEntry,
} from '../wellness'
import { DEFAULT_WATER_GOAL_ML, sumWater, type WaterData } from './useWater'
import { activityEntries, buildDaily } from '../daily'
import { useDailyMetrics } from './useDailyMetrics'
import { useRecordSet } from './useRecordSet'

export interface NoteData extends Record<string, unknown> {
  hub: Hub
  title: string
  body: string
}
export interface WeightData extends Record<string, unknown> {
  kg: number
}
export const HISTORY_DAYS = 40

export interface WaterDay {
  date: string
  ml: number
}

/** Everything a hub page needs. Extras (water, periods) fail quietly; the hub's own records drive loading and error. */
export function useWellnessHub(hub: Hub) {
  const bus = useBunnyBus()
  const { profile } = useProfile()
  const today = todayISO()
  const from = useMemo(() => toISO(addDays(parseISO(today), -(HISTORY_DAYS - 1))), [today])
  const liver = hub === 'liver'
  const wellness = useRecordSet<WellnessData>('wellness_log', { from, to: today })
  const notes = useRecordSet<NoteData>('health_note')
  const appts = useRecordSet<AppointmentData>('appointment')
  const labs = useRecordSet<LabData>('lab_result', {}, liver)
  const weights = useRecordSet<WeightData>('weight_log', {}, liver)
  const [water, setWater] = useState<WaterDay[] | null>(null)
  const [periods, setPeriods] = useState<PeriodData[] | null>(null)
  const [busy, setBusy] = useState(false)
  const waterFrom = toISO(addDays(parseISO(today), -6))

  useEffect(() => {
    let alive = true
    records
      .list<WaterData>('water', { from: waterFrom, to: today })
      .then((list) => {
        if (!alive) return
        setWater(windowDays(today, 7).map((d) => ({ date: d, ml: sumWater(list.filter((r) => r.date === d)) })))
      })
      .catch(() => alive && setWater(null))
    if (hub === 'pcos') {
      records
        .list<PeriodData>('period')
        .then((list) => alive && setPeriods(list.map((r) => r.data)))
        .catch(() => alive && setPeriods(null))
    }
    return () => {
      alive = false
    }
  }, [waterFrom, today, hub])

  const entries: WellnessEntry[] = useMemo(
    () => wellness.items.filter((r) => !!r.date).map((r) => ({ ...r.data, date: r.date as string })),
    [wellness.items],
  )
  const todayRec = wellness.items.find((r) => r.date === today)
  // Sleep, steps and exercise come from the dedicated logs when a day has one (lib/daily.ts), else from the check-in.
  const metrics = useDailyMetrics({ from, to: today })
  const points = useMemo(() => buildDaily(metrics.days, entries, metrics.sources), [metrics.days, entries, metrics.sources])
  /** Check-ins with the preferred source, plus days that only have a sleep, steps or activity log. For averages, charts and insights. */
  const metricEntries = useMemo(() => activityEntries(entries, points), [entries, points])
  const weekly = useMemo(() => {
    const raw = weeklySummary(entries, today)
    const m = weeklySummary(metricEntries, today)
    // "Check-ins" still counts real check-ins only.
    return { current: { ...m.current, loggedDays: raw.current.loggedDays }, previous: { ...m.previous, loggedDays: raw.previous.loggedDays } }
  }, [entries, metricEntries, today])
  const streak = useMemo(() => checkInStreak(entries, today), [entries, today])
  const notesList = useMemo(() => notes.items.filter((r) => r.data.hub === hub), [notes.items, hub])
  const apptList: AppointmentEntry[] = useMemo(
    () => forHub(appts.items.filter((r) => !!r.date).map((r) => ({ ...r.data, id: r.id, date: r.date as string })), hub),
    [appts.items, hub],
  )
  const labEntries: LabEntry[] = useMemo(
    () => labs.items.filter((r) => !!r.date).map((r) => ({ ...r.data, id: r.id, date: r.date as string })),
    [labs.items],
  )
  const labGroups = useMemo(() => groupLabs(labEntries), [labEntries])
  const weight = useMemo(
    () => weightSummary(weights.items.filter((r) => !!r.date).map((r) => ({ id: r.id, date: r.date as string, kg: Number(r.data.kg) }))),
    [weights.items],
  )
  const waterGoalMl = profile.waterGoalMl && profile.waterGoalMl > 0 ? profile.waterGoalMl : DEFAULT_WATER_GOAL_ML
  const waterAvgMl = useMemo(() => {
    const days = (water ?? []).filter((d) => d.ml > 0)
    return days.length ? days.reduce((s, d) => s + d.ml, 0) / days.length : null
  }, [water])
  const cycle: Analytics | null = useMemo(
    () => (periods ? analyse(withProfilePeriod(periods, profile.lastPeriodStart, profile.lastPeriodEnd), [], today) : null),
    [periods, profile.lastPeriodStart, profile.lastPeriodEnd, today],
  )
  const recs = useMemo(() => recommendations({ hub, weekly, waterAvgMl, waterGoalMl }), [hub, weekly, waterAvgMl, waterGoalMl])
  const patterns = useMemo(() => insights(metricEntries, today), [metricEntries, today])
  const appointments = useMemo(() => splitAppointments(apptList, today), [apptList, today])

  const required = [wellness, notes, appts, ...(liver ? [labs, weights] : [])]
  const loading = required.some((s) => s.loading)
  const error = required.find((s) => s.error)?.error ?? null
  const reload = useCallback(async () => {
    await Promise.all([wellness.reload(), notes.reload(), appts.reload(), labs.reload(), weights.reload()])
  }, [wellness, notes, appts, labs, weights])

  /** Create or update the check-in of `date`. Resolves true on success; the bunny cheers on the way. */
  const saveCheckIn = useCallback(
    async (date: string, data: WellnessData): Promise<boolean> => {
      const clean = cleanWellness(data)
      if (isEmptyWellness(clean)) return false
      setBusy(true)
      try {
        const existing = wellness.items.find((r) => r.date === date)
        let saved = existing
          ? await wellness.update(existing.id, date, clean)
          : await wellness.create(date, clean, `wellness_log-${date}`)
        // Another device may already have created today's record; make sure our values are the ones stored.
        if (saved && !existing && JSON.stringify(saved.data) !== JSON.stringify(clean)) saved = await wellness.update(saved.id, date, clean)
        if (!saved) return false
        const active = (clean.exerciseMin ?? 0) >= 30
        bus.react(active ? 'excited' : 'motivational', { line: pickLine(active ? 'excited' : 'motivational') })
        return true
      } finally {
        setBusy(false)
      }
    },
    [wellness, bus],
  )

  return {
    today,
    hub,
    loading,
    error,
    reload,
    busy,
    entries,
    metricEntries,
    todayData: todayRec?.data ?? null,
    weekly,
    streak,
    saveCheckIn,
    notes: notesList,
    notesApi: notes,
    appointments,
    apptApi: appts,
    labGroups,
    labsApi: labs,
    weight,
    weightApi: weights,
    water,
    waterGoalMl,
    waterAvgMl,
    cycle,
    recs,
    patterns,
  }
}
