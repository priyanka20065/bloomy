import { lazy, type ReactNode } from 'react'
import { useCycleFeatures } from '../../lib/hooks/useCycleFeatures'

const NotFound = lazy(() => import('../../pages/NotFound').then((m) => ({ default: m.NotFound })))

/**
 * Route guard for cycle pages. Male profiles get the normal app NotFound page, which names no
 * feature. The cycle data is kept and the page returns when the profile changes back.
 */
export function CycleRoute({ children }: { children: ReactNode }) {
  return useCycleFeatures() ? <>{children}</> : <NotFound />
}
