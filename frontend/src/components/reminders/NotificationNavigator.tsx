/**
 * Phase 10: applies notification-click navigation and renders nothing.
 *
 * When a notification click focuses an open Bloomly tab, the Service Worker posts
 * `{ type: 'BLOOMLY_NAVIGATE', route }` to that tab. This component listens for that message on
 * `navigator.serviceWorker` and calls the router's `navigate(route)` only when `route` is an exact
 * Target_Route; an unknown route, an external URL, a wrong type, or non-object data is ignored
 * (Requirements 9.2, 9.4).
 */
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { isTargetRoute } from '../../lib/reminders/copy'

/**
 * Same value as `NAVIGATE_MESSAGE_TYPE` in `lib/pwa/sw.ts`. Defined locally because `sw.ts` is the
 * Service Worker entry and must not be imported into the app bundle. Keep the two in sync.
 */
export const NAVIGATE_MESSAGE_TYPE = 'BLOOMLY_NAVIGATE'

/** Minimal event source the navigator listens on; `navigator.serviceWorker` by default. */
export interface MessageSourceLike {
  addEventListener(type: 'message', listener: (event: Event) => void): void
  removeEventListener(type: 'message', listener: (event: Event) => void): void
}

export interface NotificationNavigatorProps {
  /** Event source for `message` events. Defaults to `navigator.serviceWorker` when supported. */
  container?: MessageSourceLike
}

/** The Target_Route carried by a valid navigate message, or `null` for anything else. */
export function navigateRouteFrom(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null
  const { type, route } = data as { type?: unknown; route?: unknown }
  if (type !== NAVIGATE_MESSAGE_TYPE) return null
  return isTargetRoute(route) ? route : null
}

function defaultContainer(): MessageSourceLike | null {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null
  return navigator.serviceWorker ?? null
}

export function NotificationNavigator({ container }: NotificationNavigatorProps = {}): null {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)

  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])

  useEffect(() => {
    const source = container ?? defaultContainer()
    if (!source) return
    const onMessage = (event: Event): void => {
      const route = navigateRouteFrom((event as MessageEvent).data)
      if (route !== null) void navigateRef.current(route)
    }
    source.addEventListener('message', onMessage)
    // Messages from the worker queue until the client message queue is enabled.
    if (!container && typeof (source as ServiceWorkerContainer).startMessages === 'function') {
      ;(source as ServiceWorkerContainer).startMessages()
    }
    return () => source.removeEventListener('message', onMessage)
  }, [container])

  return null
}

export default NotificationNavigator
