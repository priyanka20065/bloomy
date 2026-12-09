import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { AppHeader } from '../ui/AppHeader'
import { BottomNav } from '../ui/BottomNav'
import { SideNav } from './SideNav'
import { AvatarMenu } from './AvatarMenu'
import { BunnyRuntime } from '../bunny/BunnyRuntime'
import { ReminderSchedulerHost } from '../reminders/ReminderSchedulerHost'
import { OfflineBanner } from '../offline/OfflineBanner'
import { headerFor, isImmersiveRoute } from '../../lib/nav'
import { useChosenConditions } from '../../lib/hooks/useChosenConditions'
import { useCycleFeatures } from '../../lib/hooks/useCycleFeatures'
import { RouteErrorBoundary } from '../app/ErrorBoundary'
import { SkipLink } from '../app/SkipLink'
import { RouteAnnouncer } from '../app/RouteAnnouncer'
import { cn } from '../../lib/cn'

export function AppLayout() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const chosen = useChosenConditions()
  const cycleEnabled = useCycleFeatures()
  const { title, back, backTo } = headerFor(pathname, chosen, cycleEnabled)
  // Full-height screens (partner Messages) hide the bottom navigation and use the whole width and height.
  const immersive = isImmersiveRoute(pathname)
  return (
    <div className="min-h-screen bg-surface lg:pl-64">
      <SkipLink />
      <RouteAnnouncer />
      <ReminderSchedulerHost />
      <SideNav />
      <AppHeader
        title={title}
        onBack={back ? () => navigate(backTo ?? '/' + pathname.split('/')[1]) : undefined}
        right={<AvatarMenu />}
        className="lg:left-64"
      />
      <main id="main" tabIndex={-1} className={cn('focus:outline-none pt-[calc(4rem+env(safe-area-inset-top,0px))]', immersive ? 'pb-0' : 'pb-28 lg:pb-12')}>
        {/* Offline banner sits above the page content; its live region stays mounted (Req 11.6).
            Top spacing applies only while the visible banner is shown, so the online layout is unchanged. */}
        <div className="mx-auto min-w-0 max-w-content px-margin has-[[data-testid=offline-banner]]:pt-space-lg lg:px-8">
          <OfflineBanner />
        </div>
        <div className={cn('mx-auto flex max-w-content flex-col', immersive ? 'gap-0 px-0 py-0' : 'gap-space-lg px-margin py-space-lg lg:px-8')}>
          <RouteErrorBoundary resetKey={pathname}>
            <Outlet />
          </RouteErrorBoundary>
          <BunnyRuntime />
        </div>
      </main>
      {!immersive && <BottomNav className="lg:hidden" />}
    </div>
  )
}

