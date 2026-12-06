import { useMemo } from 'react'
import { SAMPLE_CYCLE } from '../../data/sample'
import { useProfile } from '../auth'
import { cycleInfo, type CycleInfo, type CycleInput } from '../cycle'

/**
 * Cycle settings from the profile. `hasData` is false until the user has entered a last period start;
 * then `input`/`info` hold sample values that callers should not present as the user's own.
 */
export function useCycle(): { input: CycleInput; info: CycleInfo; hasData: boolean } {
  const { profile } = useProfile()
  const { lastPeriodStart, cycleLength, periodLength } = profile
  return useMemo(() => {
    const sample = SAMPLE_CYCLE()
    const input: CycleInput = {
      lastPeriodStart: lastPeriodStart ?? sample.lastPeriodStart,
      cycleLength: cycleLength && cycleLength > 0 ? cycleLength : sample.cycleLength,
      periodLength: periodLength && periodLength > 0 ? periodLength : sample.periodLength,
    }
    return { input, info: cycleInfo(input), hasData: !!lastPeriodStart }
  }, [lastPeriodStart, cycleLength, periodLength])
}
