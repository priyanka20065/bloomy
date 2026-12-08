import { useMemo } from 'react'
import { useOptionalProfile } from '../auth'
import { chosenConditionIds, type ConditionId } from '../conditions'

/**
 * Hub ids the signed-in user chose, in catalogue order. Reads the stored profile through the same
 * optional auth context as the other read-only hooks, so it is empty (and never throws) outside
 * AuthProvider or while signed out.
 */
export function useChosenConditions(): readonly ConditionId[] {
  const profile = useOptionalProfile()
  return useMemo(() => chosenConditionIds(profile), [profile])
}
