import { useEffect, useState } from 'react'
import { useConnectivity } from '../../lib/offline/connectivity'
import { Icon } from '../ui/Icon'

/** Offline_Banner copy (Req 11.6). Generated_Copy only, never User_Entered_Content (Req 11.7). */
export const OFFLINE_BANNER_TEXT =
  "You're offline. New water, meal, mood, and activity logs will wait on this device and sync when the connection returns."

/** Polite announcement made when the connection comes back (Req 11.8). */
export const BACK_ONLINE_TEXT = "You're back online. Waiting logs will sync now."

/** How long the back-online announcement stays in the live region before it is cleared. */
export const BACK_ONLINE_CLEAR_MS = 5000

/**
 * Offline banner for the app layout (Req 11.6-11.9, 22.11).
 * The polite live region stays mounted at all times so screen readers read each change:
 * it holds the visible banner while offline and a visually hidden announcement right
 * after the connection returns. Text wraps from 320 px; there is no motion.
 */
export function OfflineBanner() {
  const connectivity = useConnectivity()
  const [previous, setPrevious] = useState(connectivity)
  const [announceOnline, setAnnounceOnline] = useState(false)

  // Adjust state during render when connectivity changes (React's "previous value" pattern).
  if (previous !== connectivity) {
    setPrevious(connectivity)
    setAnnounceOnline(previous === 'offline' && connectivity === 'online')
  }

  useEffect(() => {
    if (!announceOnline) return
    const timer = setTimeout(() => setAnnounceOnline(false), BACK_ONLINE_CLEAR_MS)
    return () => clearTimeout(timer)
  }, [announceOnline])

  const offline = connectivity === 'offline'

  return (
    <div role="status" aria-live="polite" aria-atomic="true" className="min-w-0">
      {offline ? (
        <div
          data-testid="offline-banner"
          className="flex min-w-0 items-start gap-2 rounded-2xl bg-secondary-container px-4 py-3 text-on-secondary-container"
        >
          <Icon name="cloud_off" className="mt-0.5 shrink-0 text-[20px]" />
          <p className="min-w-0 flex-1 break-words font-body-md text-body-md">{OFFLINE_BANNER_TEXT}</p>
        </div>
      ) : announceOnline ? (
        <p className="sr-only">{BACK_ONLINE_TEXT}</p>
      ) : null}
    </div>
  )
}
