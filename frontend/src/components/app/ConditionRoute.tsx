import { lazy, type ReactNode } from 'react'
import { useChosenConditions } from '../../lib/hooks/useChosenConditions'
import type { ConditionId } from '../../lib/conditions'

const NotFound = lazy(() => import('../../pages/NotFound').then((m) => ({ default: m.NotFound })))

/**
 * Route guard for a condition hub. Renders the hub only for users who chose the condition; everyone
 * else gets the normal app NotFound page, which names no condition.
 */
export function ConditionRoute({ id, children }: { id: ConditionId; children: ReactNode }) {
  const chosen = useChosenConditions()
  return chosen.includes(id) ? <>{children}</> : <NotFound />
}
