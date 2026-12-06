// Feature: phase-10-polish-release, Property 12: Service worker routing never caches API or Files and honors the shell rules
// **Validates: Requirements 9.3, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8, 18.9, 18.10**
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { cacheName, decideStrategy, isStaleCacheName, notificationClickRoute, shouldCacheResponse } from '../lib/pwa/swRouting'
import type { CacheKind } from '../lib/pwa/swRouting'
import { TARGET_ROUTE } from '../lib/reminders/copy'

const RUNS = { numRuns: 200 }

const APP_ORIGIN = 'https://bloomly.example'
const ORIGINS = [
  APP_ORIGIN,
  'https://other.example',
  'https://fonts.googleapis.com',
  'https://fonts.gstatic.com',
  'https://FONTS.GSTATIC.COM',
  'http://fonts.googleapis.com',
  'https://fonts.googleapis.com.evil.example',
] as const
const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD'] as const
const STATUSES = [0, 200, 204, 206, 301, 404, 500] as const
const KINDS: readonly CacheKind[] = ['shell', 'assets', 'fonts']

// Independent oracles (not imported from swRouting.ts).
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com'])

/** Decode ASCII `%XX` escapes, lower-case, collapse repeated slashes, then test `/api` or `/api/...`. */
function oracleIsApi(pathname: string): boolean {
  const decoded = pathname.replace(/%([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
  const path = decoded.toLowerCase().replace(/\/+/g, '/')
  return path === '/api' || path.startsWith('/api/')
}

function oracleStrategy(url: URL, method: string, sameOrigin: boolean, isNavigation: boolean): string {
  if (method !== 'GET' || oracleIsApi(url.pathname)) return 'network-only'
  if (sameOrigin && url.pathname.startsWith('/assets/')) return 'cache-first'
  if (sameOrigin && isNavigation) return 'network-first-shell'
  if (url.protocol === 'https:' && FONT_HOSTS.has(url.hostname)) return 'cache-first'
  return 'passthrough'
}

// Path generator: leading slashes, a first segment that may be an API, Files, or asset
// variant (case changes, `%`-encoded `api`), then more segments joined by `/` or `//`.
const firstSegment = fc.constantFrom(
  'api', 'API', 'Api', '%61pi', '%41PI', 'a%70i', '%61%70%69', 'ap%69',
  'assets', 'ASSETS', 'Assets', 'files', 'life', 'health', 'apix', 'api-docs', 'apiary', '%61pix', 'assetsx', '',
)
const segment = fc.oneof(
  fc.constantFrom('files', 'FILES', 'api', 'assets', 'records', 'index-abc.js', 'x', 'medicines', '%66iles'),
  fc.stringMatching(/^[A-Za-z0-9_-]{1,8}$/),
)
const separator = fc.constantFrom('/', '//')
const pathArb = fc
  .tuple(
    fc.constantFrom('/', '//', '///'),
    firstSegment,
    fc.array(fc.tuple(separator, segment), { maxLength: 4 }),
    fc.boolean(),
    fc.constantFrom('', '?v=1', '?next=/api/x', '#/api'),
  )
  .map(([lead, first, rest, trailingSlash, suffix]) => {
    const tail = rest.map(([sep, seg]) => sep + seg).join('')
    return lead + first + tail + (trailingSlash ? '/' : '') + suffix
  })

const requestArb = fc.record({
  origin: fc.constantFrom(...ORIGINS),
  path: pathArb,
  method: fc.constantFrom(...METHODS),
  isNavigation: fc.boolean(),
  status: fc.constantFrom(...STATUSES),
})

// Concatenate instead of `new URL(path, origin)`, which would read `//api/x` as a host.
const toUrl = (origin: string, path: string) => new URL(origin + path)

describe('Property 12: service worker routing', () => {
  it('decideStrategy follows the API, asset, shell, font, and passthrough rules', () => {
    fc.assert(
      fc.property(requestArb, ({ origin, path, method, isNavigation }) => {
        const url = toUrl(origin, path)
        const sameOrigin = url.origin === APP_ORIGIN
        const strategy = decideStrategy(url, method, sameOrigin, isNavigation)
        expect(strategy).toBe(oracleStrategy(url, method, sameOrigin, isNavigation))
        if (oracleIsApi(url.pathname) || method !== 'GET') expect(strategy).toBe('network-only')
      }),
      RUNS,
    )
  })

  it('shouldCacheResponse is true only for a GET 200 to a non-API path', () => {
    fc.assert(
      fc.property(requestArb, ({ origin, path, method, status }) => {
        const url = toUrl(origin, path)
        const expected = method === 'GET' && status === 200 && !oracleIsApi(url.pathname)
        expect(shouldCacheResponse(url, method, status)).toBe(expected)
        if (oracleIsApi(url.pathname)) expect(shouldCacheResponse(url, method, status)).toBe(false)
      }),
      RUNS,
    )
  })

  it('isStaleCacheName selects exactly the Bloomly caches that are not current', () => {
    const version = fc.stringMatching(/^[A-Za-z0-9._-]{1,10}$/)
    const nameCase = (v: string) =>
      fc.oneof(
        // Non-Bloomly caches are never stale.
        fc.record({
          name: fc.oneof(
            fc.string(),
            fc.constantFrom('Bloomly-assets-' + v, 'BLOOMLY-shell-' + v, 'workbox-precache', 'bloomly' + v, ''),
          ),
          stale: fc.constant(false),
        }).filter(({ name }) => !name.startsWith('bloomly-')),
        // The three current cache names are kept.
        fc.record({ name: fc.constantFrom(...KINDS).map((k) => cacheName(k, v)), stale: fc.constant(false) }),
        // Any other `bloomly-` name is stale, including other versions and near-misses.
        fc.record({
          name: fc.oneof(
            fc.string().map((s) => 'bloomly-' + s),
            fc.tuple(fc.constantFrom(...KINDS), fc.constantFrom(v + '0', '0' + v, v.toUpperCase() + 'X', 'old')).map(
              ([k, other]) => cacheName(k, other),
            ),
            fc.constantFrom(...KINDS).map((k) => `bloomly-${k}-${v}-old`),
          ),
          stale: fc.constant(true),
        }).filter(({ name }) => !KINDS.some((k) => name === `bloomly-${k}-${v}`)),
      )
    fc.assert(
      fc.property(
        version.chain((v) => fc.tuple(fc.constant(v), nameCase(v))),
        ([v, { name, stale }]) => {
          for (const k of KINDS) expect(cacheName(k, v)).toBe(`bloomly-${k}-${v}`)
          expect(isStaleCacheName(name, v)).toBe(stale)
        },
      ),
      RUNS,
    )
  })

  it('notificationClickRoute always returns a Target_Route or /', () => {
    const routes = Object.values(TARGET_ROUTE)
    const allowed = new Set<string>([...routes, '/'])
    const route = fc.constantFrom(...routes)
    const nearMiss = route.chain((r) =>
      fc.constantFrom(r + '/', r.toUpperCase(), ' ' + r, r + '?x=1', 'https://evil.example' + r, '//evil.example' + r),
    )
    const dataArb = fc.oneof(
      fc.anything(),
      fc.string(),
      route,
      nearMiss,
      fc.record({ route: fc.oneof(route, nearMiss, fc.anything()) }),
    )
    fc.assert(
      fc.property(dataArb, (data) => {
        const result = notificationClickRoute(data)
        expect(allowed.has(result)).toBe(true)
        const candidate =
          typeof data === 'string'
            ? data
            : data !== null && typeof data === 'object'
              ? (data as { route?: unknown }).route
              : undefined
        const exact = typeof candidate === 'string' && routes.includes(candidate)
        expect(result).toBe(exact ? candidate : '/')
      }),
      RUNS,
    )
  })
})
