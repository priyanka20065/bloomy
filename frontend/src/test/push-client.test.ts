// Client side of Web Push: support detection, subscribe / unsubscribe against a stubbed PushManager
// and fetch, the uploaded schedule (UTC, allow-listed types and routes, tag = Reminder_Key, no user
// text), debouncing, and duplicate suppression by tag.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOKEN_KEY } from '../lib/api'
import { REMINDER_TYPES, TARGET_ROUTE, isReminderType, isTargetRoute, reminderKey } from '../lib/reminders/copy'
import { buildNotification } from '../lib/reminders/notify'
import type { ReminderOccurrence } from '../lib/reminders/occurrences'
import { normalizePrefs } from '../lib/reminders/prefs'
import {
  MAX_PUSH_ITEMS,
  buildPushItems,
  collectPushOccurrences,
  decodeBase64Url,
  pushSupported,
  resetPushForTests,
  subscribePush,
  syncPushSchedule,
  unsubscribePush,
} from '../lib/reminders/push'
import { REMINDER_SETTINGS_COPY } from '../pages/ReminderSettings'

const KEY_BYTES = new Uint8Array(65).map((_, i) => (i === 0 ? 4 : i))
const KEY_B64URL = btoa(String.fromCharCode(...KEY_BYTES)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const ENDPOINT = 'https://push.example.test/send/abc123'

interface Call {
  method: string
  path: string
  body: unknown
}

function stubBrowser(permission: NotificationPermission = 'granted') {
  const unsubscribe = vi.fn(async () => true)
  let current: unknown = null
  const subscription = {
    endpoint: ENDPOINT,
    options: { applicationServerKey: KEY_BYTES.buffer },
    toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: 'P256', auth: 'AUTH' } }),
    unsubscribe,
  }
  const subscribe = vi.fn(async (_options: unknown) => {
    current = subscription
    return subscription
  })
  const registration = { pushManager: { getSubscription: vi.fn(async () => current), subscribe } }
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: async () => registration, ready: Promise.resolve(registration) },
  })
  vi.stubGlobal('PushManager', class {})
  ;(window as unknown as Record<string, unknown>).PushManager = class {}
  vi.stubGlobal('Notification', { permission })
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
  const calls: Call[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url).replace(/^\/api/, '')
      calls.push({ method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      if (path === '/push/key') return new Response(JSON.stringify({ publicKey: KEY_B64URL }), { status: 200 })
      if (path === '/push/subscription' && init?.method === 'DELETE') return new Response(null, { status: 204 })
      return new Response(JSON.stringify({ id: 1, count: 0 }), { status: 200 })
    }),
  )
  return { calls, subscribe, unsubscribe, registration, setCurrent: (v: unknown) => (current = v), subscription }
}

function occ(type: (typeof REMINDER_TYPES)[number], day: string, time: string, source = 'src'): ReminderOccurrence {
  return { type, day, time, key: reminderKey(type, source, day, time), route: TARGET_ROUTE[type] }
}

const NOW = new Date(2030, 0, 10, 8, 0)

beforeEach(() => {
  resetPushForTests()
  localStorage.setItem(TOKEN_KEY, 'tkn')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, 'PushManager')
  Reflect.deleteProperty(navigator, 'serviceWorker')
  localStorage.clear()
})

describe('pushSupported', () => {
  it('is false in a plain jsdom window and subscribe/unsubscribe are silent no-ops', async () => {
    expect(pushSupported()).toBe(false)
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    expect(await subscribePush()).toBe(false)
    await expect(unsubscribePush()).resolves.toBeUndefined()
    syncPushSchedule([occ('water', '2030-01-10', '09:00')], { now: NOW, debounceMs: 0 })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('is true when service worker, Push API, Notification and a secure context exist', () => {
    stubBrowser()
    expect(pushSupported()).toBe(true)
  })
})

describe('subscribePush', () => {
  it('fetches the key, subscribes with userVisibleOnly and posts the subscription', async () => {
    const env = stubBrowser()
    expect(await subscribePush()).toBe(true)
    expect(env.subscribe).toHaveBeenCalledTimes(1)
    const options = env.subscribe.mock.calls[0][0] as { userVisibleOnly: boolean; applicationServerKey: Uint8Array }
    expect(options.userVisibleOnly).toBe(true)
    expect(Array.from(options.applicationServerKey)).toEqual(Array.from(KEY_BYTES))
    expect(env.calls).toEqual([
      { method: 'GET', path: '/push/key', body: undefined },
      { method: 'POST', path: '/push/subscription', body: { endpoint: ENDPOINT, keys: { p256dh: 'P256', auth: 'AUTH' } } },
    ])
  })

  it('never asks for permission and does nothing unless it is already granted', async () => {
    const env = stubBrowser('default')
    expect(await subscribePush()).toBe(false)
    expect(env.calls).toEqual([])
    expect(env.subscribe).not.toHaveBeenCalled()
  })

  it('reports false and stays quiet when the server fails', async () => {
    stubBrowser()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'no' }), { status: 500 })))
    expect(await subscribePush()).toBe(false)
  })
})

describe('unsubscribePush', () => {
  it('clears the schedule, deletes the subscription and unsubscribes the browser', async () => {
    const env = stubBrowser()
    await subscribePush()
    env.calls.length = 0
    await unsubscribePush()
    expect(env.calls).toEqual(
      expect.arrayContaining([
        { method: 'PUT', path: '/push/schedule', body: { items: [] } },
        { method: 'DELETE', path: '/push/subscription', body: { endpoint: ENDPOINT } },
      ]),
    )
    expect(env.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('starts its server calls before the session token can be cleared (logout)', async () => {
    const env = stubBrowser()
    await subscribePush()
    env.calls.length = 0
    const done = unsubscribePush()
    localStorage.removeItem(TOKEN_KEY)
    await done
    const headers = (vi.mocked(fetch).mock.calls.at(-1)?.[1]?.headers ?? {}) as Record<string, string>
    expect(headers.Authorization).toBe('Bearer tkn')
    expect(env.calls.map((c) => c.method).sort()).toEqual(['DELETE', 'PUT'])
  })
})

describe('buildPushItems', () => {
  it('uploads UTC instants, allow-listed type and route, the Reminder_Key as tag and nothing else', () => {
    const items = buildPushItems([occ('appointments', '2030-01-10', '09:30', 'rec-9')], NOW)
    const due = new Date(2030, 0, 10, 9, 30)
    expect(items).toEqual([
      { fireAt: due.toISOString(), type: 'appointments', route: TARGET_ROUTE.appointments, tag: reminderKey('appointments', 'rec-9', '2030-01-10', '09:30') },
    ])
    expect(Object.keys(items[0]).sort()).toEqual(['fireAt', 'route', 'tag', 'type'])
    expect(items[0].fireAt).toMatch(/Z$/)
    for (const item of items) {
      expect(isReminderType(item.type)).toBe(true)
      expect(isTargetRoute(item.route)).toBe(true)
    }
  })

  it('drops past items, items beyond 7 days, quiet-hour items and bad tags; sorts by time', () => {
    const items = buildPushItems(
      [
        occ('water', '2030-01-10', '07:00'), // past
        occ('water', '2030-01-10', '23:00'), // quiet 22:00-07:00
        occ('water', '2030-01-17', '07:30'), // within 7 days
        occ('water', '2030-01-17', '07:15'), // within 7 days, earlier
        occ('water', '2030-01-17', '08:30'), // beyond 7 days from 08:00
        { ...occ('water', '2030-01-11', '10:00'), route: '/elsewhere' },
        { ...occ('water', '2030-01-11', '11:00'), key: 'k'.repeat(121) },
        { ...occ('water', '2030-01-11', '12:00'), type: 'chat' as never },
        occ('water', '2030-01-11', '13:00'),
      ],
      NOW,
      { quietStart: '22:00', quietEnd: '07:00' },
    )
    expect(items.map((i) => i.tag)).toEqual([
      reminderKey('water', 'src', '2030-01-11', '13:00'),
      reminderKey('water', 'src', '2030-01-17', '07:15'),
      reminderKey('water', 'src', '2030-01-17', '07:30'),
    ])
  })

  it('caps the upload at 500 items', () => {
    const many: ReminderOccurrence[] = []
    for (let i = 0; i < 700; i += 1) many.push(occ('habits', '2030-01-12', '10:00', `h${i}`))
    expect(buildPushItems(many, NOW)).toHaveLength(MAX_PUSH_ITEMS)
  })

  it('computes eight local days of occurrences from the stored settings only', () => {
    const prefs = normalizePrefs({ water: true })
    const data = { profile: { waterReminders: { enabled: true, from: '09:00', to: '10:00', everyMin: 30 } } }
    const all = collectPushOccurrences(data, prefs, NOW)
    expect(all).toHaveLength(8 * 3)
    expect(new Set(all.map((o) => o.key)).size).toBe(all.length)
    expect(JSON.stringify(buildPushItems(all, NOW))).not.toMatch(/name|title|note/i)
  })

  it('shares the tag with the in-app notification so the two replace each other', () => {
    const o = occ('medicines', '2030-01-10', '09:00', 'm-1')
    expect(buildPushItems([o], NOW)[0].tag).toBe(buildNotification(o, false).tag)
    expect(buildPushItems([o], NOW)[0].tag).toBe(buildNotification(o, true).tag)
  })
})

describe('syncPushSchedule', () => {
  const occurrences = [occ('water', '2030-01-10', '09:00')]

  it('debounces to one upload with the latest content, then skips an unchanged schedule', async () => {
    vi.useFakeTimers()
    const env = stubBrowser()
    await subscribePush()
    env.calls.length = 0
    syncPushSchedule([occ('water', '2030-01-10', '08:30')], { now: NOW })
    syncPushSchedule(occurrences, { now: NOW })
    await vi.advanceTimersByTimeAsync(2500)
    const puts = env.calls.filter((c) => c.method === 'PUT')
    expect(puts).toHaveLength(1)
    expect((puts[0].body as { items: unknown[] }).items).toHaveLength(1)
    syncPushSchedule(occurrences, { now: NOW })
    await vi.advanceTimersByTimeAsync(2500)
    expect(env.calls.filter((c) => c.method === 'PUT')).toHaveLength(1)
  })

  it('skips while offline and while this device has no subscription', async () => {
    vi.useFakeTimers()
    const env = stubBrowser()
    syncPushSchedule(occurrences, { now: NOW })
    await vi.advanceTimersByTimeAsync(2500)
    expect(env.calls).toEqual([])
    await subscribePush()
    env.calls.length = 0
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    syncPushSchedule(occurrences, { now: NOW })
    await vi.advanceTimersByTimeAsync(2500)
    expect(env.calls).toEqual([])
    online.mockRestore()
  })

  it('does nothing when notification permission is not granted', async () => {
    vi.useFakeTimers()
    const env = stubBrowser('denied')
    syncPushSchedule(occurrences, { now: NOW })
    await vi.advanceTimersByTimeAsync(2500)
    expect(env.calls).toEqual([])
  })
})

describe('decodeBase64Url', () => {
  it('decodes the 65-byte public key', () => {
    expect(Array.from(decodeBase64Url(KEY_B64URL))).toEqual(Array.from(KEY_BYTES))
  })
})

describe('reminders screen copy', () => {
  it('says reminders arrive when Bloomly is closed for 7 days after the last open, and mentions iPhone', () => {
    expect(REMINDER_SETTINGS_COPY.delivery).toMatch(/even when Bloomly is closed/)
    expect(REMINDER_SETTINGS_COPY.delivery).toMatch(/last 7 days/)
    expect(REMINDER_SETTINGS_COPY.iphone).toMatch(/Home Screen/)
    expect(REMINDER_SETTINGS_COPY.iphone).toMatch(/iOS 16\.4/)
    expect(JSON.stringify(REMINDER_SETTINGS_COPY)).not.toMatch(/only while Bloomly is open/)
  })
})
