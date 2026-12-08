import { useEffect, useState } from 'react'
import { cycleInfo, type CycleInput } from '../cycle'
import { useCycle } from '../hooks/useCycle'
import { useCycleFeatures } from '../hooks/useCycleFeatures'
import { useBunnyBus } from './reactionBus'
import type { BunnyState } from './states'

export const MINUTE_MS = 60_000

/** Late_Night: 22:00 through 04:59 local time. */
export const isLateNight = (d: Date): boolean => d.getHours() >= 22 || d.getHours() < 5

/**
 * Ambient_State for `now`. The menstrual rule only applies to the user's own cycle data (5.1, 5.4),
 * then Late_Night gives Sleepy (5.2), otherwise Happy (5.3).
 */
export function deriveAmbient(now: Date, cycle: { hasData: boolean; input: CycleInput }): BunnyState {
  if (cycle.hasData && cycleInfo(cycle.input, now).phase === 'menstrual') return 'periodSupport'
  if (isLateNight(now)) return 'sleepy'
  return 'happy'
}

/** Current time, refreshed every minute and right away when the document becomes visible again (5.5). */
export function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const tick = () => setNow(new Date())
    const id = setInterval(tick, MINUTE_MS)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') tick()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])
  return now
}

/** Keeps the bus's Ambient_State in step with the clock and the user's cycle settings. */
export function useAmbientSync(): void {
  const bus = useBunnyBus()
  const now = useMinuteClock()
  const { input, hasData: stored } = useCycle()
  // Male profiles never get the period-support ambient state; the stored cycle data is kept.
  const cycleOn = useCycleFeatures()
  const hasData = stored && cycleOn
  const { lastPeriodStart, cycleLength, periodLength } = input
  useEffect(() => {
    bus.setAmbient(deriveAmbient(now, { hasData, input: { lastPeriodStart, cycleLength, periodLength } }))
  }, [bus, now, hasData, lastPeriodStart, cycleLength, periodLength])
}
