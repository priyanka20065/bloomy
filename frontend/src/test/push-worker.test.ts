// Service worker push handling: the fixed generic copy per type, nothing from the payload text,
// unknown payloads ignored, and re-subscribing after the browser drops a subscription.
import { describe, expect, it } from 'vitest'
import {
  registerWorkerHandlers,
  type PushNotificationOptionsLike,
  type WorkerEventMapLike,
  type WorkerScopeLike,
} from '../lib/pwa/sw'
import { notificationClickRoute } from '../lib/pwa/swRouting'
import { REMINDER_COPY, REMINDER_TYPES, TARGET_ROUTE, isTargetRoute, reminderKey } from '../lib/reminders/copy'

type Shown = { title: string; options: PushNotificationOptionsLike }

function makeScope() {
  const shown: Shown[] = []
  const subscribed: unknown[] = []
  const listeners = new Map<string, (event: never) => void>()
  const scope = {
    location: { origin: 'https://bloomly.test' },
    caches: { open: async () => ({}), keys: async () => [], delete: async () => true },
    clients: { claim: async () => undefined, matchAll: async () => [], openWindow: async () => null },
    registration: {
      showNotification: async (title: string, options: PushNotificationOptionsLike) => {
        shown.push({ title, options })
      },
      pushManager: {
        subscribe: async (options: unknown) => {
          subscribed.push(options)
          return {}
        },
      },
    },
    fetch: async () => new Response(''),
    skipWaiting: async () => undefined,
    addEventListener(type: string, listener: (event: never) => void) {
      listeners.set(type, listener)
    },
  } as unknown as WorkerScopeLike
  registerWorkerHandlers(scope, 'test')
  const fire = async <K extends keyof WorkerEventMapLike>(type: K, event: Omit<WorkerEventMapLike[K], 'waitUntil'>) => {
    const waits: Promise<unknown>[] = []
    const full = { ...event, waitUntil: (p: Promise<unknown>) => void waits.push(p) } as WorkerEventMapLike[K]
    ;(listeners.get(type) as (event: WorkerEventMapLike[K]) => void)(full)
    await Promise.all(waits)
  }
  return { shown, subscribed, fire, listeners }
}

const pushOf = (payload: unknown) => ({ data: { json: () => payload } })

describe('service worker push handler', () => {
  it('registers push and pushsubscriptionchange listeners', () => {
    const { listeners } = makeScope()
    expect(listeners.has('push')).toBe(true)
    expect(listeners.has('pushsubscriptionchange')).toBe(true)
  })

  it.each(REMINDER_TYPES)('shows the generic copy for %s with tag, icon, badge and route data', async (type) => {
    const { shown, fire } = makeScope()
    const tag = reminderKey(type, 'src-1', '2030-01-02', '09:30')
    await fire('push', pushOf({ type, route: TARGET_ROUTE[type], tag }))
    expect(shown).toEqual([
      {
        title: REMINDER_COPY[type].title,
        options: {
          body: REMINDER_COPY[type].body,
          tag,
          icon: '/icons/icon-192.png',
          badge: '/icons/icon-192.png',
          data: { type, route: TARGET_ROUTE[type] },
        },
      },
    ])
  })

  it('shows the generic partner copy for the partner type and opens /life/partner', async () => {
    const { shown, fire } = makeScope()
    await fire('push', pushOf({ type: 'partner', route: '/life/partner', tag: 'bloomly-partner-message', body: 'private words' }))
    expect(shown).toEqual([
      {
        title: 'Bloomly',
        options: {
          body: 'Your partner sent you a message.',
          tag: 'bloomly-partner-message',
          icon: '/icons/icon-192.png',
          badge: '/icons/icon-192.png',
          data: { type: 'partner', route: '/life/partner' },
        },
      },
    ])
    expect(isTargetRoute('/life/partner')).toBe(true)
    expect(notificationClickRoute({ type: 'partner', route: '/life/partner' })).toBe('/life/partner')
  })

  it('ignores the partner type on any route other than /life/partner', async () => {
    const { shown, fire } = makeScope()
    await fire('push', pushOf({ type: 'partner', route: TARGET_ROUTE.water, tag: 't' }))
    await fire('push', pushOf({ type: 'partner', route: '/', tag: 't' }))
    expect(shown).toEqual([])
  })

  it('never displays text carried by the payload', async () => {
    const { shown, fire } = makeScope()
    await fire('push', pushOf({ type: 'water', route: TARGET_ROUTE.water, tag: 't', title: 'Secret', body: 'Metformin 500 mg' }))
    expect(JSON.stringify(shown)).not.toMatch(/Secret|Metformin/)
    expect(shown).toHaveLength(1)
  })

  it('ignores unknown types, unknown routes, bad tags, empty and malformed payloads', async () => {
    const { shown, fire } = makeScope()
    await fire('push', pushOf({ type: 'chat', route: TARGET_ROUTE.water, tag: 't' }))
    await fire('push', pushOf({ type: 'water', route: 'https://evil.example/', tag: 't' }))
    await fire('push', pushOf({ type: 'water', route: '/life/other', tag: 't' }))
    await fire('push', pushOf({ type: 'water', route: TARGET_ROUTE.water, tag: '' }))
    await fire('push', pushOf({ type: 'water', route: TARGET_ROUTE.water, tag: 'x'.repeat(121) }))
    await fire('push', pushOf({ type: 'water', route: TARGET_ROUTE.water }))
    await fire('push', pushOf('text'))
    await fire('push', pushOf(null))
    await fire('push', { data: null })
    await fire('push', { data: { json: () => { throw new Error('bad json') } } })
    expect(shown).toEqual([])
  })

  it('re-subscribes with the old server key after pushsubscriptionchange', async () => {
    const { subscribed, fire } = makeScope()
    const key = new Uint8Array([4, 1, 2, 3]).buffer
    await fire('pushsubscriptionchange', { oldSubscription: { options: { applicationServerKey: key } } })
    expect(subscribed).toEqual([{ userVisibleOnly: true, applicationServerKey: key }])
  })

  it('does nothing on pushsubscriptionchange when the old key is unknown', async () => {
    const { subscribed, fire } = makeScope()
    await fire('pushsubscriptionchange', { oldSubscription: null })
    expect(subscribed).toEqual([])
  })
})
