// Phase 10 task 17.2: browser storage and request scope audit. While the Reminder_Scheduler runs with
// seeded records and notifications fire, the only browser storage written is the Device_Reminder_Switch
// (plus the auth session keys), sessionStorage, IndexedDB, and Cache Storage are untouched, and every
// request goes through the authenticated API client. Offline replay posts only `{items}` to the sync route.
// Validates: Requirements 1.6, 2.5, 7.6, 27.9
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { ReminderSchedulerHost } from '../components/reminders/ReminderSchedulerHost'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider } from '../lib/auth'
import { resetConnectivityForTests } from '../lib/offline/connectivity'
import { OfflineProvider, useOffline } from '../lib/offline/OfflineProvider'
import type { QueuedEntry } from '../lib/offline/queue'
import { MemoryQueueStore } from '../lib/offline/volatileStore'
import { DEVICE_REMINDER_KEY } from '../lib/reminders/device'

const TOKEN = 'audit-session-token-5d2e'
const USER_ID = 'user-77'
const AUTH_AND_DEVICE_KEYS = [TOKEN_KEY, USER_KEY, DEVICE_REMINDER_KEY]
const TODAY = '2026-03-10'

const USER = {
  id: USER_ID,
  email: 'ana@example.com',
  name: 'Ana',
  profile: {
    onboardingCompleted: true,
    notifications: { appointments: true, medicines: true, planner: true, habits: true, hidePreviews: false },
  },
}

interface Call { method: string; url: URL; headers: Record<string, string>; body: string | undefined }
let calls: Call[] = []

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const requestUrl = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
const view = (type: string, id: string, data: Record<string, unknown>, date: string | null) => ({
  id, type, clientId: null, date, data, createdAt: '2026-03-01T09:00:00Z', updatedAt: '2026-03-01T09:00:00Z',
})

const fetchFake = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(requestUrl(input), 'http://localhost')
  calls.push({
    method: init?.method ?? 'GET',
    url,
    headers: (init?.headers ?? {}) as Record<string, string>,
    body: typeof init?.body === 'string' ? init.body : undefined,
  })
  if (url.pathname === '/api/me') return json(USER)
  if (url.pathname === '/api/records/sync') {
    const items = (JSON.parse(String(init?.body)) as { items: { clientId: string }[] }).items
    return json({ records: items.map((i) => ({ clientId: i.clientId })) })
  }
  if (url.pathname === '/api/records/appointment') {
    // Due 09:30 today: 10:00 start, 30 minutes before.
    return json([view('appointment', 'a1', { doctor: 'Dr Rao', time: '10:00', remindBefore: 30 }, TODAY)])
  }
  if (url.pathname.startsWith('/api/records/')) return json([])
  return json({ error: 'Unexpected' }, 404)
})

// ---- Browser spies -----------------------------------------------------------------------------
interface StorageWrite { area: 'local' | 'session'; op: string; key: string | null }
let writes: StorageWrite[] = []
let spies: MockInstance[] = []
let indexedDbSpy: { open: ReturnType<typeof vi.fn>; deleteDatabase: ReturnType<typeof vi.fn> }
let cachesSpy: { open: ReturnType<typeof vi.fn>; match: ReturnType<typeof vi.fn>; has: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn>; keys: ReturnType<typeof vi.fn> }
let shown: { title: string; options: NotificationOptions | undefined }[] = []

class FakeNotification {
  static permission = 'granted'
  static requestPermission = vi.fn()
  constructor(title: string, options?: NotificationOptions) {
    shown.push({ title, options })
  }
}

const areaOf = (s: Storage): 'local' | 'session' => (s === sessionStorage ? 'session' : 'local')
function spyOnStorage() {
  for (const op of ['setItem', 'removeItem', 'clear'] as const) {
    const original = Storage.prototype[op] as (this: Storage, ...args: string[]) => void
    spies.push(
      vi.spyOn(Storage.prototype, op).mockImplementation(function (this: Storage, ...args: string[]) {
        writes.push({ area: areaOf(this), op, key: args[0] ?? null })
        return original.apply(this, args)
      }),
    )
  }
}

const settle = async (rounds = 3) => {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
  }
}

function expectAuthenticatedApiCall(c: Call) {
  expect(c.url.pathname.startsWith('/api/')).toBe(true)
  expect(c.url.origin).toBe('http://localhost')
  expect(c.headers.Authorization).toBe(`Bearer ${TOKEN}`)
  expect(c.url.pathname + c.url.search).not.toContain(USER_ID)
  expect(c.body ?? '').not.toContain(USER_ID)
}

beforeEach(() => {
  calls = []
  writes = []
  shown = []
  spies = []
  localStorage.clear()
  sessionStorage.clear()
  // Seeding happens before the spies are installed, so it is not counted.
  localStorage.setItem(TOKEN_KEY, TOKEN)
  localStorage.setItem(USER_KEY, JSON.stringify(USER))
  localStorage.setItem(DEVICE_REMINDER_KEY, 'true')
  vi.stubGlobal('fetch', fetchFake)
  vi.stubGlobal('Notification', FakeNotification)
  indexedDbSpy = { open: vi.fn(), deleteDatabase: vi.fn() }
  vi.stubGlobal('indexedDB', indexedDbSpy)
  cachesSpy = { open: vi.fn(), match: vi.fn(), has: vi.fn(), delete: vi.fn(), keys: vi.fn() }
  vi.stubGlobal('caches', cachesSpy)
  resetConnectivityForTests()
  spyOnStorage()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  for (const spy of spies) spy.mockRestore()
  fetchFake.mockClear()
  localStorage.clear()
  sessionStorage.clear()
  resetConnectivityForTests()
})

describe('Phase 10 storage and request scope audit', () => {
  // Real promise/IO ticks are interleaved with 32 fake 30 s intervals, so allow extra time.
  it('reminder scheduler writes only the device switch key and makes only authenticated GET reads', { timeout: 20_000 }, async () => {
    // Only the intervals and Date are faked; promises and setTimeout run for real.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(new Date(2026, 2, 10, 9, 29, 0))

    render(
      <AuthProvider>
        <ReminderSchedulerHost />
      </AuthProvider>,
    )
    await settle()
    // 16 minutes in 30 s steps: crosses the 09:30 due time and the 15 minute data reload.
    for (let i = 0; i < 32; i++) {
      await act(async () => {
        vi.advanceTimersByTime(30_000)
      })
      await settle(2)
    }

    // The notification fired, once.
    expect(shown.length).toBe(1)

    // Storage: nothing but the allowed keys, and nothing in sessionStorage.
    expect(writes.filter((w) => w.area === 'session')).toEqual([])
    expect(sessionStorage.length).toBe(0)
    expect(writes.filter((w) => w.op === 'clear')).toEqual([])
    const keys = new Set(writes.map((w) => w.key))
    for (const key of keys) expect(AUTH_AND_DEVICE_KEYS).toContain(key)
    expect(Object.keys(localStorage).sort()).toEqual([...AUTH_AND_DEVICE_KEYS].sort())
    // Scheduler data (the seeded appointment) never lands in storage.
    expect(JSON.stringify({ ...localStorage })).not.toContain('Dr Rao')

    // IndexedDB and Cache Storage untouched.
    expect(indexedDbSpy.open).not.toHaveBeenCalled()
    expect(indexedDbSpy.deleteDatabase).not.toHaveBeenCalled()
    expect(cachesSpy.open).not.toHaveBeenCalled()
    expect(cachesSpy.match).not.toHaveBeenCalled()
    expect(cachesSpy.delete).not.toHaveBeenCalled()

    // Requests: authenticated, /api/ paths only, no user id, read-only for scheduler data.
    const schedulerCalls = calls.filter((c) => c.url.pathname.startsWith('/api/records/'))
    expect(schedulerCalls.length).toBeGreaterThan(0)
    expect(new Set(schedulerCalls.map((c) => c.url.pathname))).toEqual(
      new Set(['/api/records/appointment', '/api/records/medicine', '/api/records/planner_note', '/api/records/habit', '/api/records/habit_log']),
    )
    for (const c of calls) {
      expectAuthenticatedApiCall(c)
      expect(c.method).toBe('GET')
      expect(c.body).toBeUndefined()
    }
  })

  it('offline replay posts only { items } to the sync route with the Authorization header', async () => {
    const entry: QueuedEntry = {
      id: 'q1',
      userId: USER_ID,
      type: 'water',
      clientId: 'c-q1',
      date: TODAY,
      data: { ml: 250 },
      queuedAt: '2026-03-10T08:00:00.000Z',
    }
    function Count() {
      return <p data-testid="count">{useOffline().waitingCount}</p>
    }
    render(
      <AuthProvider>
        <ToastProvider>
          <OfflineProvider store={new MemoryQueueStore([entry])}>
            <Count />
          </OfflineProvider>
        </ToastProvider>
      </AuthProvider>,
    )
    await settle()
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    await settle()

    const syncs = calls.filter((c) => c.url.pathname === '/api/records/sync')
    expect(syncs.length).toBeGreaterThan(0)
    for (const c of syncs) {
      expectAuthenticatedApiCall(c)
      expect(c.method).toBe('POST')
      const body = JSON.parse(c.body as string) as Record<string, unknown>
      expect(Object.keys(body)).toEqual(['items'])
      expect(c.body).not.toMatch(/user/i)
      const items = body.items as Record<string, unknown>[]
      expect(items.length).toBeGreaterThan(0)
      for (const item of items) expect(item).not.toHaveProperty('userId')
    }
    for (const c of calls) expectAuthenticatedApiCall(c)
    expect(screen.getByTestId('count').textContent).toBe('0')

    // A provided store never opens IndexedDB, and nothing else is written to browser storage.
    expect(indexedDbSpy.open).not.toHaveBeenCalled()
    expect(cachesSpy.open).not.toHaveBeenCalled()
    expect(writes.filter((w) => w.area === 'session')).toEqual([])
    for (const w of writes) expect(AUTH_AND_DEVICE_KEYS).toContain(w.key)
  })
})
