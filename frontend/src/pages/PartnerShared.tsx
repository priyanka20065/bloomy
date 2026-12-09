/** One shared category at /life/partner/view/:category: today and the last 7 days. */
import { Navigate, useParams } from 'react-router-dom'
import { PartnerDetail } from '../components/partner/PartnerDetail'
import { Card, ErrorState, Skeleton } from '../components/ui'
import { usePartnerState, usePartnerView } from '../lib/hooks/usePartnerData'
import { isCategory } from '../lib/partnerSummary'

export function PartnerShared() {
  const { category: param } = useParams<{ category: string }>()
  const category = isCategory(param) ? param : null
  const { state, error, reload } = usePartnerState()
  const shared = state !== null && state.linked && category !== null && state.theirShare[category]
  const { today, view, error: viewError, reload: reloadView } = usePartnerView(shared)

  if (category === null) return <Navigate to="/life/partner" replace />
  if (error && !state) return <ErrorState message="We could not load your partner details." onRetry={() => void reload()} />
  if (!state) {
    return (
      <Card role="status" aria-label="Loading partner" className="flex flex-col gap-3">
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-14 w-full" />
      </Card>
    )
  }
  // Not linked, or a category the partner does not share, is not reachable.
  if (!shared || !state.linked) return <Navigate to="/life/partner" replace />
  if (viewError && !view) return <ErrorState message={`We could not load what ${state.partner.name} shares.`} onRetry={() => void reloadView()} />
  if (!view) {
    return (
      <Card role="status" aria-label="Loading shared details" className="flex flex-col gap-3">
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-12 w-full" />
      </Card>
    )
  }
  return <PartnerDetail category={category} name={state.partner.name} view={view} today={today} onChanged={() => void reloadView()} />
}
