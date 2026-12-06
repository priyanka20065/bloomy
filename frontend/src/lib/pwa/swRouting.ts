// Pure Service_Worker routing and caching decisions (Phase 10, design section 11).
// No DOM or worker globals: `sw.ts` and the tests import these functions directly.

import { isTargetRoute } from '../reminders/copy'

export type Strategy = 'network-only' | 'cache-first' | 'network-first-shell' | 'passthrough'

/** The Service_Worker's cache kinds; each cache name carries the Cache_Version. */
export type CacheKind = 'shell' | 'assets' | 'fonts'

/** Every Bloomly cache name starts with this prefix. */
export const CACHE_PREFIX = 'bloomly-'

/** The app shell document stored on a successful navigation. */
export const SHELL_URL = '/index.html'

/** Route used when a notification click carries no valid Target_Route. */
export const FALLBACK_ROUTE = '/'

const FONT_HOSTS: ReadonlySet<string> = new Set(['fonts.googleapis.com', 'fonts.gstatic.com'])

/**
 * Path normalized for the `/api/` check: percent-decoded, lower-cased, with
 * repeated slashes collapsed, so `//api/x`, `/API/x`, and `/%61pi/x` still
 * count as API paths and are never cached.
 */
function normalizedPath(url: URL): string {
  let path = url.pathname
  try {
    path = decodeURIComponent(path)
  } catch {
    // Keep the raw path when it is not valid percent-encoding.
  }
  return path.replace(/\/{2,}/g, '/').toLowerCase()
}

/** True for `/api` and everything under `/api/`, which includes the Files_API at `/api/files`. */
export function isApiPath(url: URL): boolean {
  const path = normalizedPath(url)
  return path === '/api' || path.startsWith('/api/')
}

function isGet(method: string): boolean {
  return method.toUpperCase() === 'GET'
}

function isFontHost(url: URL): boolean {
  return url.protocol === 'https:' && FONT_HOSTS.has(url.hostname.toLowerCase())
}

/**
 * Strategy for one request. `/api/*` (Files_API included) and every non-GET
 * request are `network-only`; same-origin `/assets/*` and Google Fonts are
 * `cache-first`; same-origin navigations are `network-first-shell`; anything
 * else is `passthrough`. `isNavigation` is the request's `mode === 'navigate'`.
 */
export function decideStrategy(url: URL, method: string, sameOrigin: boolean, isNavigation = false): Strategy {
  if (!isGet(method) || isApiPath(url)) return 'network-only'
  if (sameOrigin && url.pathname.startsWith('/assets/')) return 'cache-first'
  if (sameOrigin && isNavigation) return 'network-first-shell'
  if (isFontHost(url)) return 'cache-first'
  return 'passthrough'
}

/** Only status 200 responses to non-API GET requests may be stored. */
export function shouldCacheResponse(url: URL, method: string, status: number): boolean {
  return isGet(method) && status === 200 && !isApiPath(url)
}

/** Cache name for `kind` that includes the Cache_Version, e.g. `bloomly-assets-<version>`. */
export function cacheName(kind: CacheKind, version: string): string {
  return `${CACHE_PREFIX}${kind}-${version}`
}

const CACHE_KINDS: readonly CacheKind[] = ['shell', 'assets', 'fonts']

/**
 * True for a Bloomly cache that is not one of the current Cache_Version's
 * cache names; activation deletes it. An exact match is used rather than
 * "contains the version", so `bloomly-assets-v10` is stale under `v1`.
 * Caches without the Bloomly prefix are never stale.
 */
export function isStaleCacheName(name: string, version: string): boolean {
  if (!name.startsWith(CACHE_PREFIX)) return false
  return !CACHE_KINDS.some((kind) => cacheName(kind, version) === name)
}

/**
 * Destination for a notification click. Accepts only an exact Target_Route
 * from the fixed Reminder_Type mapping, read from `data.route` (or `data`
 * itself when it is a string); anything else goes to `/`.
 */
export function notificationClickRoute(data: unknown): string {
  const route =
    typeof data === 'string'
      ? data
      : data !== null && typeof data === 'object'
        ? (data as { route?: unknown }).route
        : undefined
  return isTargetRoute(route) ? route : FALLBACK_ROUTE
}
