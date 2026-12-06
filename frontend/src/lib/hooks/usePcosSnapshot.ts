import { useEffect, useMemo, useState } from 'react'
import { useProfile } from '../auth'
import { activityEntries, buildDaily } from '../daily'
import { addDays, parseISO, todayISO, toISO } from '../dates'
import { analyse, withProfilePeriod, type Analytics, type PeriodData } from '../period'
import { records } from '../records'
import { weeklySummary, windowDays, type WeeklySummary } from '../wellness'
import { useDailyMetrics } from './useDailyMetrics'
export interface PcosSnapshot {
  loading: boolean
  weekly: WeeklySummary
  cycle: Analytics | null
  /** True when there is at least one check-in, sleep, steps or activity log in the last 7 days or at least one logged cycle. */
  hasData: boolean
}
/** Read-only summary for the Health page card. Any load error just means "no data": the card then shows a prompt. */
export function usePcosSnapshot(): PcosSnapshot {
  const { profile } = useProfile()
  const today = todayISO()
  const from = toISO(addDays(parseISO(today), -13))
  const metrics = useDailyMetrics({ from, to: today })
  const [periods, setPeriods] = useState<PeriodData[]>([])
  const [periodsLoading, setPeriodsLoading] = useState(true)
  useEffect(() => {
    let alive = true
    records
      .list<PeriodData>('period')
      .catch(() => [])
      .then((p) => {
        if (!alive) return
        setPeriods(p.map((r) => r.data))
        setPeriodsLoading(false)
      })
    return () => {
      alive = false
    }
  }, [today])
  const points = useMemo(() => buildDaily(metrics.days, metrics.wellness, metrics.sources), [metrics.days, metrics.wellness, metrics.sources])
  const weekly = useMemo(() => {
    const raw = weeklySummary(metrics.wellness, today)
    const m = weeklySummary(activityEntries(metrics.wellness, points), today)
    // "Check-ins" still counts real check-ins only.
    return { current: { ...m.current, loggedDays: raw.current.loggedDays }, previous: { ...m.previous, loggedDays: raw.previous.loggedDays } }
  }, [metrics.wellness, points, today])
  const cycle = useMemo(
    () => (periods.length || profile.lastPeriodStart ? analyse(withProfilePeriod(periods, profile.lastPeriodStart, profile.lastPeriodEnd), [], today) : null),
    [periods, profile.lastPeriodStart, profile.lastPeriodEnd, today],
  )
  const week = new Set(windowDays(today, 7))
  const logged = points.some((p) => week.has(p.date) && (p.sleepHours !== null || p.steps !== null || p.activeMin !== null))
  return { loading: metrics.loading || periodsLoading, weekly, cycle, hasData: weekly.current.loggedDays > 0 || logged || (cycle?.cycles.length ?? 0) > 0 }
}
