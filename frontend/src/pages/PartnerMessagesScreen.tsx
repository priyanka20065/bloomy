/** Messages with the partner at /life/partner/messages: a full-height screen with the composer at the bottom. */
import { Navigate } from 'react-router-dom'
import { PartnerMessages } from '../components/partner/PartnerMessages'
import { Card, ErrorState, Skeleton } from '../components/ui'
import { usePartnerState } from '../lib/hooks/usePartnerData'

export function PartnerMessagesScreen() {
  const { state, error, reload } = usePartnerState()
  if (error && !state) {
    return (
      <div className="px-margin py-space-lg">
        <ErrorState message="We could not load your partner details." onRetry={() => void reload()} />
      </div>
    )
  }
  if (!state) {
    return (
      <Card role="status" aria-label="Loading messages" className="m-margin flex flex-col gap-3">
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-14 w-full" />
      </Card>
    )
  }
  if (!state.linked) return <Navigate to="/life/partner" replace />
  return <PartnerMessages name={state.partner.name} theme={state.myTheme} />
}
