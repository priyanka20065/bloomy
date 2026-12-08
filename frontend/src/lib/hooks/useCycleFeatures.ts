import { useOptionalProfile } from '../auth'
import { cycleFeaturesEnabled } from '../sex'

/**
 * False when the signed-in user's profile says male. Cycle features (Period Tracker, cycle cards,
 * PCOS) are hidden then; the data stays stored and returns when the profile changes back.
 * Like `useChosenConditions`, it never throws outside AuthProvider.
 */
export function useCycleFeatures(): boolean {
  return cycleFeaturesEnabled(useOptionalProfile())
}
