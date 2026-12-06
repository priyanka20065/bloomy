// Service_Worker event handlers driven through hand-written fakes (Phase 10, task 13.7).
// Requirements 9.1-9.4, 18.3, 18.4, 18.6, 18.7, 18.10, 19.3, 27.13.

import { describe, expect, it } from 'vitest'
import {
  NAVIGATE_MESSAGE_TYPE,
  SHELL_PRECACHE,
  SKIP_WAITING_MESSAGE,
  registerWorkerHandlers,
  type CacheLike,
  type CacheStorageLike,
  type ClientMatchOptionsLike,
  type ClientsLike,
  type ExtendableEventLike,
  type FetchEventLike,
  type MessageEventLike,
  type NotificationEventLike,
  type WindowClientLike,
  type WorkerEventMapLike,
  type WorkerScopeLike,
} from '../lib/pwa/sw'
import { SHELL_URL, cacheName } from '../lib/pwa/swRouting'
import { TARGET_ROUTE } from '../lib/reminders/copy'

const ORIGIN = 'https://bloomly.test'
const VERSION = 'v1'

class FakeCache implements CacheLike {
  readonly entries = new Map<string, Response>()
  readonly added: string[][] = []

  private key(request: Request | string): string {
    return typeof request === 'string' ? request : request.url
  }

  match(request: Request | string): Promise<Response | undefined> {
    return Promise.resolve(this.entries.get(this.key(request)))
  }

  put(request: Request | string, response: Response): Promise<void> {
    this.entries.set(this.key(request), response)
    return Promise.resolve()
  }

  addAll(requests: string[]): Promise<void> {
    this.added.push([...requests])
    return Promise.resolve()
  }
}

class FakeCacheStorage implements CacheStorageLike {
  readonly stores = new Map<string, FakeCache>()
  readonly opened: string[] = []
  readonly deleted: string[] = []

  constructor(names: readonly string[] = []) {
    for (const name of names) this.stores.set(name, new FakeCache())
  }

  open(name: string): Promise<CacheLike> {
    this.opened.push(name)
    let cache = this.stores.get(name)
    if (!cache) {
      cache = new FakeCache()
      this.stores.set(name, cache)
    }
    return Promise.resolve(cache)
  }

  keys(): Promise<string[]> {
    return Promise.resolve([...this.stores.keys()])
  }

  delete(name: string): Promise<boolean> {
    this.deleted.push(name)
    return Promise.resolve(this.stores.delete(name))
  }
}

class FakeWindowClient implements WindowClientLike {
  focusCount = 0
  readonly messages: unknown[] = []

  constructor(readonly url: string) {}

  focus(): Promise<WindowClientLike> {
    this.focusCount++
    return Promise.resolve(this)
  }

  postMessage(message: unknown): void {
    this.messages.push(message)
  }
}

class FakeClients implements ClientsLike {
  claimCount = 0
  readonly matchAllCalls: (ClientMatchOptionsLike | undefined)[] = []
  readonly opened: string[] = []

  constructor(readonly windows: FakeWindowClient[] = []) {}

  claim(): Promise<void> {
    this.claimCount++
    return Promise.resolve()
  }

  matchAll(options?: ClientMatchOptionsLike): Promise<readonly WindowClientLike[]> {
    this.matchAllCalls.push(options)
    return Promise.resolve(this.windows)
  }

  openWindow(url: string): Promise<WindowClientLike | null> {
    this.opened.push(url)
    return Promise.resolve(new FakeWindowClient(new URL(url, ORIGIN).href))
  }
}

type AnyListener = (event: unknown) => void

class FakeScope implements WorkerScopeLike {
  readonly location = { origin: ORIGIN }
  readonly fetched: Request[] = []
  skipWaitingCount = 0
  fetchImpl: (request: Request) => Promise<Response> = () => Promise.reject(new Error('no network expected'))
  private readonly listeners = new Map<string, AnyListener[]>()

  constructor(
    readonly caches: FakeCacheStorage = new FakeCacheStorage(),
    readonly clients: FakeClients = new FakeClients(),
  ) {}

  fetch(request: Request): Promise<Response> {
    this.fetched.push(request)
    return this.fetchImpl(request)
  }

  skipWaiting(): Promise<void> {
    this.skipWaitingCount++
    return Promise.resolve()
  }

  addEventListener<K extends keyof WorkerEventMapLike>(type: K, listener: (event: WorkerEventMapLike[K]) => void): void {
    const list = this.listeners.get(type) ?? []
    list.push(listener as AnyListener)
    this.listeners.set(type, list)
  }

  dispatch<K extends keyof WorkerEventMapLike>(type: K, event: WorkerEventMapLike[K]): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }
}

class FakeEvent implements ExtendableEventLike {
  readonly waits: Promise<unknown>[] = []

  waitUntil(promise: Promise<unknown>): void {
    this.waits.push(promise)
  }

  /** Await every `waitUntil` promise, including ones added while earlier ones ran. */
  async settle(): Promise<void> {
    let done = 0
    while (done < this.waits.length) {
      const pending = this.waits.slice(done)
      done = this.waits.length
      await Promise.all(pending)
    }
  }
}

class FakeFetchEvent extends FakeEvent implements FetchEventLike {
  readonly responses: Promise<Response>[] = []

  constructor(readonly request: Request) {
    super()
  }

  respondWith(response: Response | Promise<Response>): void {
    this.responses.push(Promise.resolve(response))
  }
}

class FakeMessageEvent extends FakeEvent implements MessageEventLike {
  constructor(readonly data: unknown) {
    super()
  }
}

class FakeNotificationEvent extends FakeEvent implements NotificationEventLike {
  closeCount = 0
  readonly notification: NotificationEventLike['notification']

  constructor(data: unknown) {
    super()
    this.notification = { data, close: () => void this.closeCount++ }
  }
}

/** A real `Request` cannot be built with `mode: 'navigate'`, so navigations use a minimal stand-in. */
function navigation(path: string): Request {
  return { url: new URL(path, ORIGIN).href, method: 'GET', mode: 'navigate' } as unknown as Request
}

function setup(cacheNames: readonly string[] = [], windows: FakeWindowClient[] = []): FakeScope {
  const scope = new FakeScope(new FakeCacheStorage(cacheNames), new FakeClients(windows))
  registerWorkerHandlers(scope, VERSION)
  return scope
}

describe('install', () => {
  it('precaches the shell into the current shell cache without skipping waiting', async () => {
    const scope = setup()
    const event = new FakeEvent()
    scope.dispatch('install', event)
    await event.settle()

    expect(scope.caches.opened).toEqual([cacheName('shell', VERSION)])
    expect(scope.caches.stores.get(cacheName('shell', VERSION))?.added).toEqual([[...SHELL_PRECACHE]])
    expect(scope.skipWaitingCount).toBe(0)
  })
})

describe('activate', () => {
  it('deletes only stale Bloomly caches and claims clients', async () => {
    const current = [cacheName('shell', VERSION), cacheName('assets', VERSION), cacheName('fonts', VERSION)]
    const stale = ['bloomly-shell-v0', 'bloomly-assets-v10', 'bloomly-fonts-old', 'bloomly-legacy']
    const foreign = ['workbox-precache', 'other-app-v1']
    const scope = setup([...current, ...stale, ...foreign])
    const event = new FakeEvent()
    scope.dispatch('activate', event)
    await event.settle()

    expect([...scope.caches.deleted].sort()).toEqual([...stale].sort())
    expect([...scope.caches.stores.keys()].sort()).toEqual([...current, ...foreign].sort())
    expect(scope.clients.claimCount).toBe(1)
    expect(scope.skipWaitingCount).toBe(0)
  })
})

describe('fetch: requests that never touch a cache', () => {
  const cases: [string, () => Request][] = [
    ['GET /api/records', () => new Request(`${ORIGIN}/api/records/mood`)],
    ['GET Files_API content', () => new Request(`${ORIGIN}/api/files/abc123/content`)],
    ['GET Files_API list', () => new Request(`${ORIGIN}/api/files?folder=x`)],
    ['navigation to the Files_API', () => navigation('/api/files/abc123/content')],
    ['POST /api/records', () => new Request(`${ORIGIN}/api/records/mood`, { method: 'POST', body: '{}' })],
    ['POST to an asset path', () => new Request(`${ORIGIN}/assets/app.js`, { method: 'POST', body: 'x' })],
    ['PUT /', () => new Request(`${ORIGIN}/`, { method: 'PUT', body: 'x' })],
    ['DELETE Files_API', () => new Request(`${ORIGIN}/api/files/abc123`, { method: 'DELETE' })],
  ]

  it.each(cases)('%s: no respondWith and no cache opened', (_label, build) => {
    const scope = setup([cacheName('shell', VERSION)])
    const event = new FakeFetchEvent(build())
    scope.dispatch('fetch', event)

    expect(event.responses).toHaveLength(0)
    expect(event.waits).toHaveLength(0)
    expect(scope.caches.opened).toEqual([])
    expect(scope.fetched).toEqual([])
  })
})

describe('fetch: navigations', () => {
  it('stores a copy of a successful navigation as the shell', async () => {
    const scope = setup()
    const network = new Response('<html>fresh</html>', { status: 200, headers: { 'content-type': 'text/html' } })
    scope.fetchImpl = () => Promise.resolve(network)
    const event = new FakeFetchEvent(navigation('/nutrition/hydration'))
    scope.dispatch('fetch', event)

    expect(event.responses).toHaveLength(1)
    const response = await event.responses[0]
    await event.settle()

    expect(response).toBe(network)
    expect(scope.fetched).toHaveLength(1)
    const stored = scope.caches.stores.get(cacheName('shell', VERSION))?.entries.get(SHELL_URL)
    expect(stored).toBeDefined()
    expect(await stored!.text()).toBe('<html>fresh</html>')
    expect(await response.text()).toBe('<html>fresh</html>')
  })

  it('serves the cached shell when the network fails', async () => {
    const scope = setup()
    const shellCache = (await scope.caches.open(cacheName('shell', VERSION))) as FakeCache
    await shellCache.put(SHELL_URL, new Response('<html>cached shell</html>', { status: 200 }))
    scope.caches.opened.length = 0
    scope.fetchImpl = () => Promise.reject(new TypeError('offline'))
    const event = new FakeFetchEvent(navigation('/health/sleep'))
    scope.dispatch('fetch', event)

    expect(event.responses).toHaveLength(1)
    const response = await event.responses[0]

    expect(await response.text()).toBe('<html>cached shell</html>')
    expect(scope.caches.opened).toEqual([cacheName('shell', VERSION)])
  })
})

describe('message', () => {
  it('skips waiting only after a SKIP_WAITING message', async () => {
    const scope = setup()
    const install = new FakeEvent()
    scope.dispatch('install', install)
    await install.settle()
    const activate = new FakeEvent()
    scope.dispatch('activate', activate)
    await activate.settle()
    expect(scope.skipWaitingCount).toBe(0)

    for (const data of [{ type: 'OTHER' }, SKIP_WAITING_MESSAGE, { type: 'skip_waiting' }, null, undefined, 42, {}]) {
      const ignored = new FakeMessageEvent(data)
      scope.dispatch('message', ignored)
      await ignored.settle()
      expect(ignored.waits).toHaveLength(0)
    }
    expect(scope.skipWaitingCount).toBe(0)

    const event = new FakeMessageEvent({ type: SKIP_WAITING_MESSAGE })
    scope.dispatch('message', event)
    expect(event.waits).toHaveLength(1)
    await event.settle()
    expect(scope.skipWaitingCount).toBe(1)
  })
})

describe('notificationclick', () => {
  const route = TARGET_ROUTE.water

  it('focuses an open Bloomly tab and asks it to navigate', async () => {
    const external = new FakeWindowClient('https://elsewhere.test/page')
    const bloomly = new FakeWindowClient(`${ORIGIN}/home`)
    const scope = setup([], [external, bloomly])
    const event = new FakeNotificationEvent({ route })
    scope.dispatch('notificationclick', event)
    await event.settle()

    expect(event.closeCount).toBe(1)
    expect(scope.clients.matchAllCalls).toEqual([{ type: 'window', includeUncontrolled: true }])
    expect(bloomly.focusCount).toBe(1)
    expect(bloomly.messages).toEqual([{ type: NAVIGATE_MESSAGE_TYPE, route }])
    expect(external.focusCount).toBe(0)
    expect(external.messages).toEqual([])
    expect(scope.clients.opened).toEqual([])
  })

  it('opens a window at the route when no Bloomly tab is open', async () => {
    const external = new FakeWindowClient('https://elsewhere.test/page')
    const scope = setup([], [external])
    const event = new FakeNotificationEvent({ route })
    scope.dispatch('notificationclick', event)
    await event.settle()

    expect(event.closeCount).toBe(1)
    expect(scope.clients.opened).toEqual([route])
    expect(external.focusCount).toBe(0)
    expect(external.messages).toEqual([])
  })

  it.each([
    ['unknown path', { route: '/unknown' }],
    ['external URL', { route: 'https://evil.test/nutrition/hydration' }],
    ['absolute same-origin URL', { route: `${ORIGIN}${route}` }],
    ['route with a suffix', { route: `${route}?x=1` }],
    ['missing data', null],
  ])('ignores %s: closes the notification only', async (_label, data) => {
    const bloomly = new FakeWindowClient(`${ORIGIN}/home`)
    const scope = setup([], [bloomly])
    const event = new FakeNotificationEvent(data)
    scope.dispatch('notificationclick', event)
    await event.settle()

    expect(event.closeCount).toBe(1)
    expect(event.waits).toHaveLength(0)
    expect(scope.clients.matchAllCalls).toEqual([])
    expect(bloomly.focusCount).toBe(0)
    expect(bloomly.messages).toEqual([])
    expect(scope.clients.opened).toEqual([])
  })
})
