// Bloomly Service_Worker source (Phase 10, design section 11 and Decision 7).
// Built into `dist/sw.js` by the Vite plugin in `vite.config.ts`, with
// `__SW_CACHE_VERSION__` replaced by the per-build Cache_Version.
//
// The worker globals are typed with small local interfaces instead of the
// `webworker` lib, which conflicts with the DOM lib under `tsc -b`. Tests import
// `registerWorkerHandlers` and pass hand-written fakes; importing this file has
// no side effect outside a real service worker global scope.

import { PARTNER_PUSH_COPY, PARTNER_ROUTE, REMINDER_COPY, isReminderType, isTargetRoute, type ReminderType } from '../reminders/copy'
import {
  SHELL_URL,
  cacheName,
  decideStrategy,
  isStaleCacheName,
  notificationClickRoute,
  shouldCacheResponse,
  type CacheKind,
} from './swRouting'

declare const __SW_CACHE_VERSION__: string

/**
 * Type of the page-to-worker message that activates a waiting worker. The page
 * posts `{ type: SKIP_WAITING_MESSAGE }` to `registration.waiting`; the worker
 * never calls `skipWaiting()` on its own (Requirement 19.3).
 */
export const SKIP_WAITING_MESSAGE = 'SKIP_WAITING'

/** Message the page posts to a waiting worker to activate it. */
export interface SkipWaitingMessage {
  readonly type: typeof SKIP_WAITING_MESSAGE
}

/**
 * Type of the worker-to-page message sent after a notification click focuses an
 * open Bloomly tab. The full message is `{ type: NAVIGATE_MESSAGE_TYPE, route }`
 * where `route` is a Target_Route.
 */
export const NAVIGATE_MESSAGE_TYPE = 'BLOOMLY_NAVIGATE'

/** Message the worker posts to a focused Bloomly tab after a notification click. */
export interface NavigateMessage {
  readonly type: typeof NAVIGATE_MESSAGE_TYPE
  readonly route: string
}

/** True only for exactly `{ type: 'SKIP_WAITING' }` (extra fields are allowed). */
export function isSkipWaitingMessage(data: unknown): data is SkipWaitingMessage {
  return (
    data !== null &&
    typeof data === 'object' &&
    (data as { type?: unknown }).type === SKIP_WAITING_MESSAGE
  )
}

/** App shell files stored on install. */
export const SHELL_PRECACHE: readonly string[] = [
  '/',
  SHELL_URL,
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-512-maskable.png',
]

/** The subset of `Cache` the worker uses. */
export interface CacheLike {
  match(request: Request | string): Promise<Response | undefined>
  put(request: Request | string, response: Response): Promise<void>
  addAll(requests: string[]): Promise<void>
}

/** The subset of `CacheStorage` the worker uses. */
export interface CacheStorageLike {
  open(name: string): Promise<CacheLike>
  keys(): Promise<string[]>
  delete(name: string): Promise<boolean>
}

/** The subset of `WindowClient` the worker uses. */
export interface WindowClientLike {
  readonly url: string
  focus(): Promise<WindowClientLike>
  postMessage(message: unknown): void
}

/** Options the worker passes to `Clients.matchAll`. */
export interface ClientMatchOptionsLike {
  type?: 'window' | 'worker' | 'sharedworker' | 'all'
  includeUncontrolled?: boolean
}

/** The subset of `Clients` the worker uses. */
export interface ClientsLike {
  claim(): Promise<void>
  matchAll(options?: ClientMatchOptionsLike): Promise<readonly WindowClientLike[]>
  openWindow(url: string): Promise<WindowClientLike | null>
}

export interface ExtendableEventLike {
  waitUntil(promise: Promise<unknown>): void
}

export interface FetchEventLike extends ExtendableEventLike {
  readonly request: Request
  respondWith(response: Response | Promise<Response>): void
}

/** The subset of `ExtendableMessageEvent` the worker uses. */
export interface MessageEventLike extends ExtendableEventLike {
  readonly data: unknown
}

/** The subset of `NotificationEvent` the worker uses. */
export interface NotificationEventLike extends ExtendableEventLike {
  readonly notification: {
    readonly data: unknown
    close(): void
  }
}

/** The subset of `PushEvent` the worker uses. */
export interface PushEventLike extends ExtendableEventLike {
  readonly data: { json(): unknown } | null
}

/** The subset of `PushSubscriptionChangeEvent` the worker uses. */
export interface PushSubscriptionChangeEventLike extends ExtendableEventLike {
  readonly oldSubscription?: { readonly options?: { readonly applicationServerKey?: ArrayBuffer | null } } | null
}

/** Options the worker passes to `showNotification`. */
export interface PushNotificationOptionsLike {
  body: string
  tag: string
  icon: string
  badge: string
  data: { type: string; route: string }
}

/** The subset of `ServiceWorkerRegistration` the push handlers use. */
export interface WorkerRegistrationLike {
  showNotification(title: string, options: PushNotificationOptionsLike): Promise<void>
  readonly pushManager: {
    subscribe(options: { userVisibleOnly: boolean; applicationServerKey: ArrayBuffer }): Promise<unknown>
  }
}

/** Events the worker listens for, keyed by event type. */
export interface WorkerEventMapLike {
  install: ExtendableEventLike
  activate: ExtendableEventLike
  fetch: FetchEventLike
  message: MessageEventLike
  notificationclick: NotificationEventLike
  push: PushEventLike
  pushsubscriptionchange: PushSubscriptionChangeEventLike
}

/** The subset of `ServiceWorkerGlobalScope` the worker uses. */
export interface WorkerScopeLike {
  readonly location: { readonly origin: string }
  readonly caches: CacheStorageLike
  readonly clients: ClientsLike
  /** Present in a real worker; the push handlers do nothing without it. */
  readonly registration?: WorkerRegistrationLike
  fetch(request: Request): Promise<Response>
  skipWaiting(): Promise<void>
  addEventListener<K extends keyof WorkerEventMapLike>(
    type: K,
    listener: (event: WorkerEventMapLike[K]) => void,
  ): void
}

function ignore(): void {
  // A failed cache write must never break the response it came from.
}

/** Store the shell files in the current version's shell cache. No automatic `skipWaiting`. */
async function precacheShell(scope: WorkerScopeLike, version: string): Promise<void> {
  const cache = await scope.caches.open(cacheName('shell', version))
  await cache.addAll([...SHELL_PRECACHE])
}

/** Delete every Bloomly cache from another Cache_Version, then take control of open clients. */
async function cleanUpAndClaim(scope: WorkerScopeLike, version: string): Promise<void> {
  const names = await scope.caches.keys()
  await Promise.all(names.filter((name) => isStaleCacheName(name, version)).map((name) => scope.caches.delete(name)))
  await scope.clients.claim()
}

/** Serve from the cache when present; otherwise fetch and store a cacheable copy. */
async function cacheFirst(
  scope: WorkerScopeLike,
  event: FetchEventLike,
  url: URL,
  kind: CacheKind,
  version: string,
): Promise<Response> {
  const request = event.request
  let cache: CacheLike | undefined
  try {
    cache = await scope.caches.open(cacheName(kind, version))
    const hit = await cache.match(request)
    if (hit) return hit
  } catch {
    cache = undefined
  }
  const response = await scope.fetch(request)
  if (cache && shouldCacheResponse(url, request.method, response.status)) {
    event.waitUntil(cache.put(request, response.clone()).catch(ignore))
  }
  return response
}

/** A navigation response that may stand in for the app shell later. */
function isStorableShell(url: URL, response: Response): boolean {
  if (response.redirected || !shouldCacheResponse(url, 'GET', response.status)) return false
  const type = response.headers.get('content-type')
  return type === null || type.toLowerCase().includes('text/html')
}

/** Network first for navigations: store the shell on success, serve the cached shell on failure. */
async function networkFirstShell(
  scope: WorkerScopeLike,
  event: FetchEventLike,
  url: URL,
  version: string,
): Promise<Response> {
  const name = cacheName('shell', version)
  try {
    const response = await scope.fetch(event.request)
    if (isStorableShell(url, response)) {
      const copy = response.clone()
      event.waitUntil(
        scope.caches
          .open(name)
          .then((cache) => cache.put(SHELL_URL, copy))
          .catch(ignore),
      )
    }
    return response
  } catch (networkError) {
    let shell: Response | undefined
    try {
      shell = await (await scope.caches.open(name)).match(SHELL_URL)
    } catch {
      shell = undefined
    }
    if (shell) return shell
    throw networkError
  }
}

/** True when the client's URL has the worker's origin, i.e. it is a Bloomly tab. */
function isBloomlyClient(scope: WorkerScopeLike, client: WindowClientLike): boolean {
  try {
    return new URL(client.url).origin === scope.location.origin
  } catch {
    return false
  }
}

/** Focus an open Bloomly tab and tell it to navigate to `route`, or open a new window at `route`. */
async function focusOrOpen(scope: WorkerScopeLike, route: string): Promise<void> {
  const clients = await scope.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const client = clients.find((candidate) => isBloomlyClient(scope, candidate))
  if (!client) {
    await scope.clients.openWindow(route)
    return
  }
  try {
    await client.focus()
  } catch {
    // The browser may refuse focus; the tab still navigates.
  }
  const message: NavigateMessage = { type: NAVIGATE_MESSAGE_TYPE, route }
  client.postMessage(message)
}

/**
 * Close the notification, then route the click. Only an exact Target_Route is
 * accepted (Requirement 9.4); any other notification data is ignored.
 */
function handleNotificationClick(scope: WorkerScopeLike, event: NotificationEventLike): void {
  event.notification.close()
  const route = notificationClickRoute(event.notification.data)
  if (!isTargetRoute(route)) return
  event.waitUntil(focusOrOpen(scope, route))
}

/** Icon and badge for push notifications. */
const PUSH_ICON = '/icons/icon-192.png'

/** The payload `{ type, route, tag }`, or `null` for anything else. Never reads payload text. */
function parsePushPayload(event: PushEventLike): { type: ReminderType | 'partner'; route: string; tag: string } | null {
  let raw: unknown
  try {
    raw = event.data ? event.data.json() : null
  } catch {
    return null
  }
  if (raw === null || typeof raw !== 'object') return null
  const { type, route, tag } = raw as { type?: unknown; route?: unknown; tag?: unknown }
  const partner = type === 'partner' && route === PARTNER_ROUTE
  if (!(partner || isReminderType(type)) || !isTargetRoute(route)) return null
  if (typeof tag !== 'string' || tag.length < 1 || tag.length > 120) return null
  return { type: partner ? 'partner' : (type as ReminderType), route, tag }
}

/**
 * Show the fixed generic copy for the pushed type. Payload text is never displayed, and a payload
 * with an unknown type or route is dropped. The same `tag` as the in-app notification makes the two
 * replace each other.
 */
function handlePush(scope: WorkerScopeLike, event: PushEventLike): void {
  const payload = parsePushPayload(event)
  const registration = scope.registration
  if (!payload || !registration) return
  const copy = payload.type === 'partner' ? PARTNER_PUSH_COPY : REMINDER_COPY[payload.type]
  event.waitUntil(
    registration
      .showNotification(copy.title, {
        body: copy.body,
        tag: payload.tag,
        icon: PUSH_ICON,
        badge: PUSH_ICON,
        data: { type: payload.type, route: payload.route },
      })
      .catch(ignore),
  )
}

/**
 * The browser dropped the subscription: subscribe again with the same server key when it is still
 * known. The page registers the new subscription with the server the next time it opens.
 */
function handleSubscriptionChange(scope: WorkerScopeLike, event: PushSubscriptionChangeEventLike): void {
  const registration = scope.registration
  const key = event.oldSubscription?.options?.applicationServerKey
  if (!registration || !key) return
  event.waitUntil(
    registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).then(ignore, ignore),
  )
}

function handleFetch(scope: WorkerScopeLike, event: FetchEventLike, version: string): void {
  const request = event.request
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return
  }
  const sameOrigin = url.origin === scope.location.origin
  const strategy = decideStrategy(url, request.method, sameOrigin, request.mode === 'navigate')
  switch (strategy) {
    case 'cache-first': {
      const kind: CacheKind = sameOrigin && url.pathname.startsWith('/assets/') ? 'assets' : 'fonts'
      event.respondWith(cacheFirst(scope, event, url, kind, version))
      return
    }
    case 'network-first-shell':
      event.respondWith(networkFirstShell(scope, event, url, version))
      return
    case 'network-only':
    case 'passthrough':
      // `/api/*` (Files_API included), non-GET, and other requests go to the
      // network untouched: no respondWith and no cache is opened.
      return
  }
}

/** Attach the worker's event listeners to `scope`, using `version` in every cache name. */
export function registerWorkerHandlers(scope: WorkerScopeLike, version: string): void {
  scope.addEventListener('install', (event) => {
    event.waitUntil(precacheShell(scope, version))
  })

  scope.addEventListener('activate', (event) => {
    event.waitUntil(cleanUpAndClaim(scope, version))
  })

  scope.addEventListener('fetch', (event) => {
    handleFetch(scope, event, version)
  })

  // Activate a waiting worker only when the page asks; install never skips waiting.
  scope.addEventListener('message', (event) => {
    if (isSkipWaitingMessage(event.data)) event.waitUntil(scope.skipWaiting())
  })

  scope.addEventListener('notificationclick', (event) => {
    handleNotificationClick(scope, event)
  })

  scope.addEventListener('push', (event) => {
    handlePush(scope, event)
  })

  scope.addEventListener('pushsubscriptionchange', (event) => {
    handleSubscriptionChange(scope, event)
  })
}

// Run only inside a real service worker global scope, never on import in tests.
if ('ServiceWorkerGlobalScope' in globalThis) {
  registerWorkerHandlers(globalThis as unknown as WorkerScopeLike, __SW_CACHE_VERSION__)
}
