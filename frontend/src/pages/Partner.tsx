/** Partner home at /life/partner: invite or link, then one row per shared category, Messages and Settings. */
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { InvitePanel } from '../components/partner/InvitePanel'
import { BunnyAvatar, Card, ErrorState, Icon, Skeleton } from '../components/ui'
import { cn } from '../lib/cn'
import { usePartnerState, usePartnerView } from '../lib/hooks/usePartnerData'
import { partnerApi, type Invite, type PartnerMessage } from '../lib/partner'
import { listTime, messagePreview, sharedCategories, summaryFor } from '../lib/partnerSummary'

function Row({ to, icon, title, summary, aside, badge }: { to: string; icon: string; title: string; summary?: ReactNode; aside?: ReactNode; badge?: ReactNode }) {
  return (
    <li>
      <Link
        to={to}
        className="flex min-h-[56px] items-center gap-3 rounded-2xl px-3 py-2 hover:bg-surface-container-low focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <span aria-hidden="true" className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-primary-container/60 text-on-primary-container">
          <Icon name={icon} className="text-[22px]" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-label-lg text-label-lg text-on-surface">{title}</span>
          {summary !== undefined && summary !== '' && <span className="truncate font-body-md text-body-md text-on-surface-variant">{summary}</span>}
        </span>
        <span className="flex flex-shrink-0 flex-col items-end gap-1">
          {aside && <span className="font-body-sm text-body-sm text-on-surface-variant">{aside}</span>}
          {badge}
        </span>
        <Icon name="chevron_right" className="flex-shrink-0 text-on-surface-variant" />
      </Link>
    </li>
  )
}

export function Partner() {
  const { state, setState, error, reload } = usePartnerState()
  const linked = state !== null && state.linked ? state : null
  const anyShared = linked !== null && Object.values(linked.theirShare).some(Boolean)
  const { today, view, error: viewError, reload: reloadView } = usePartnerView(anyShared)
  const [last, setLast] = useState<PartnerMessage | null | undefined>(undefined)

  useEffect(() => {
    if (!linked) return
    let alive = true
    partnerApi
      .messages()
      .then((list) => {
        if (alive) setLast(list.length > 0 ? list[list.length - 1] : null)
      })
      .catch(() => {
        if (alive) setLast(null)
      })
    return () => {
      alive = false
    }
    // Only when the link appears: the Messages screen has the live list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked !== null])

  const header = (
    <div className="min-w-0">
      <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Partner</h2>
      <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">Stay close, and share only what you choose.</p>
    </div>
  )

  if (error && !state) {
    return (
      <>
        {header}
        <ErrorState message="We could not load your partner details." onRetry={() => void reload()} />
      </>
    )
  }
  if (!state) {
    return (
      <>
        {header}
        <Card role="status" aria-label="Loading partner" className="flex flex-col gap-3">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-14 w-full" />
        </Card>
      </>
    )
  }
  if (!state.linked) {
    return (
      <>
        {header}
        <InvitePanel invite={state.invite} onInvite={(invite: Invite) => setState({ linked: false, invite })} onLinked={(s) => setState(s)} />
      </>
    )
  }

  const name = state.partner.name
  const categories = sharedCategories(state.theirShare)
  return (
    <>
      <div className="flex items-center gap-3">
        <BunnyAvatar size="sm" alt="" />
        <div className="min-w-0">
          <h2 className="truncate font-headline-md text-headline-md text-on-surface">{name}</h2>
          <p className="font-body-sm text-body-sm text-on-surface-variant">Linked with you</p>
        </div>
      </div>
      <Card as="section" aria-label={`With ${name}`} className="flex flex-col gap-1 p-2">
        {categories.length === 0 && (
          <p className="px-3 py-2 font-body-md text-body-md text-on-surface-variant">{name} has not shared anything with you yet.</p>
        )}
        {anyShared && viewError && !view && <ErrorState message={`We could not load what ${name} shares.`} onRetry={() => void reloadView()} />}
        <ul className="flex flex-col">
          {categories.map((c) => (
            <Row
              key={c.id}
              to={`/life/partner/view/${c.id}`}
              icon={c.icon}
              title={c.title}
              summary={view ? summaryFor(c.id, view, today) : viewError ? '' : 'Loading\u2026'}
            />
          ))}
          <Row
            to="/life/partner/messages"
            icon="chat_bubble"
            title="Messages"
            summary={last === undefined ? 'Loading\u2026' : last === null ? 'No messages yet. Say hello.' : messagePreview(last)}
            aside={last ? listTime(last.createdAt) : undefined}
            badge={
              state.unread > 0 ? (
                <span className={cn('inline-flex min-h-6 min-w-6 items-center justify-center rounded-full bg-primary px-2 font-label-sm text-label-sm text-on-primary')}>
                  {state.unread}
                  <span className="sr-only"> new</span>
                </span>
              ) : undefined
            }
          />
          <Row to="/life/partner/settings" icon="settings" title="Settings" summary="What you share, background, password" />
        </ul>
      </Card>
    </>
  )
}
