// Example tests for the pure Service_Worker routing and caching decisions (task 5.12).
// Requirements: 9.4, 18.2, 18.5, 18.6, 18.7, 18.8, 18.9, 18.10, 27.13
import { describe, expect, it } from 'vitest'
import {
  CACHE_PREFIX,
  FALLBACK_ROUTE,
  cacheName,
  decideStrategy,
  isApiPath,
  isStaleCacheName,
  notificationClickRoute,
  shouldCacheResponse,
} from '../lib/pwa/swRouting'
import { TARGET_ROUTE } from '../lib/reminders/copy'

const ORIGIN = 'https://bloomly.example'
// Concatenate instead of `new URL(path, ORIGIN)`, which would read `//api/x` as a host.
const u = (path: string) => new URL(ORIGIN + path)

describe('decideStrategy', () => {
  it('sends API and Files paths to the network only, for GET and POST', () => {
    for (const path of ['/api/records/water', '/api/files/x']) {
      expect(decideStrategy(u(path), 'GET', true)).toBe('network-only')
      expect(decideStrategy(u(path), 'POST', true)).toBe('network-only')
      expect(decideStrategy(u(path), 'GET', true, true)).toBe('network-only')
    }
  })

  it('never caches a cross-origin /api/ URL (direct backend calls)', () => {
    const cross = new URL('https://bloomly-backend-j9ix.onrender.com/api/records/water')
    for (const method of ['GET', 'POST']) {
      expect(decideStrategy(cross, method, false)).toBe('network-only')
      expect(decideStrategy(cross, method, false, true)).toBe('network-only')
      expect(shouldCacheResponse(cross, method, 200)).toBe(false)
    }
  })

  it('treats double-slash, upper-case, and percent-encoded API paths as API', () => {
    for (const path of ['//api/x', '/API/x', '/%61pi/x']) {
      expect(isApiPath(u(path))).toBe(true)
      expect(decideStrategy(u(path), 'GET', true)).toBe('network-only')
    }
  })

  it('sends every non-GET request to the network only', () => {
    expect(decideStrategy(u('/assets/x'), 'POST', true)).toBe('network-only')
    expect(decideStrategy(u('/health'), 'PUT', true, true)).toBe('network-only')
  })

  it('serves same-origin /assets/ cache-first and cross-origin /assets/ passthrough', () => {
    expect(decideStrategy(u('/assets/index-abc.js'), 'GET', true)).toBe('cache-first')
    expect(decideStrategy(new URL('https://cdn.example/assets/index-abc.js'), 'GET', false)).toBe(
      'passthrough',
    )
  })

  it('uses network-first-shell only for same-origin navigations', () => {
    expect(decideStrategy(u('/health'), 'GET', true, true)).toBe('network-first-shell')
    expect(decideStrategy(u('/'), 'GET', true, false)).toBe('passthrough')
  })

  it('caches Google Fonts over https only', () => {
    expect(decideStrategy(new URL('https://fonts.gstatic.com/s/x.woff2'), 'GET', false)).toBe(
      'cache-first',
    )
    expect(
      decideStrategy(new URL('https://fonts.googleapis.com/css2?family=Nunito'), 'GET', false),
    ).toBe('cache-first')
    expect(decideStrategy(new URL('http://fonts.gstatic.com/s/x.woff2'), 'GET', false)).toBe(
      'passthrough',
    )
  })
})

describe('shouldCacheResponse', () => {
  it('stores only status 200 GET responses', () => {
    const asset = u('/assets/index-abc.js')
    expect(shouldCacheResponse(asset, 'GET', 200)).toBe(true)
    for (const status of [206, 404, 500, 0]) {
      expect(shouldCacheResponse(asset, 'GET', status)).toBe(false)
    }
    expect(shouldCacheResponse(asset, 'POST', 200)).toBe(false)
  })

  it('never stores API or Files responses, even with status 200', () => {
    for (const path of ['/api/records/water', '/api/files/x', '//api/x', '/API/x', '/%61pi/x']) {
      expect(shouldCacheResponse(u(path), 'GET', 200)).toBe(false)
    }
  })
})

describe('cache names', () => {
  it('builds bloomly-<kind>-<version> names', () => {
    expect(cacheName('shell', 'v2')).toBe('bloomly-shell-v2')
    expect(cacheName('assets', 'v2')).toBe('bloomly-assets-v2')
    expect(cacheName('fonts', 'v2')).toBe('bloomly-fonts-v2')
    expect(cacheName('assets', 'v2').startsWith(CACHE_PREFIX)).toBe(true)
  })

  it('marks old-version Bloomly caches stale and keeps current ones', () => {
    expect(isStaleCacheName('bloomly-assets-v1', 'v2')).toBe(true)
    expect(isStaleCacheName('bloomly-shell-v1', 'v2')).toBe(true)
    for (const kind of ['shell', 'assets', 'fonts'] as const) {
      expect(isStaleCacheName(cacheName(kind, 'v2'), 'v2')).toBe(false)
    }
  })

  it('treats a version that only contains the current one as stale', () => {
    expect(isStaleCacheName('bloomly-assets-v10', 'v1')).toBe(true)
    expect(isStaleCacheName('bloomly-assets-v1', 'v1')).toBe(false)
  })

  it('never touches caches without the Bloomly prefix', () => {
    expect(isStaleCacheName('other-app-v1', 'v2')).toBe(false)
    expect(isStaleCacheName('workbox-precache', 'v2')).toBe(false)
  })
})

describe('notificationClickRoute', () => {
  it('accepts each fixed Target_Route from data.route or a plain string', () => {
    for (const route of Object.values(TARGET_ROUTE)) {
      expect(notificationClickRoute({ type: 'water', route })).toBe(route)
      expect(notificationClickRoute(route)).toBe(route)
    }
  })

  it('rejects unknown, absolute, and external routes and non-object data', () => {
    const rejected: unknown[] = [
      { route: '/life/unknown' },
      { route: `${ORIGIN}/health/sleep` },
      { route: 'https://evil.example/health/sleep' },
      { route: '//evil.example/health/sleep' },
      'https://evil.example',
      '/settings',
      null,
      undefined,
      42,
      {},
    ]
    for (const data of rejected) {
      expect(notificationClickRoute(data)).toBe(FALLBACK_ROUTE)
    }
  })
})
