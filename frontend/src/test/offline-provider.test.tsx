/**
 * OfflineProvider replay triggers (Phase 10 task 10.8): per-user loading, one Replay per trigger (app
 * start, `online`, page visible, 60 s timer), the timer stopping when the queue empties, the 401 pause
 * until the same user signs in again, confirmed entries leaving the waiting list, and the content-free
 * Quiet_Error for a dropped entry. Uses MemoryQueueStore and fake interval timers; `records.sync` is
 * spied on directly so no request goes through api().
 * Validates: Requirements 13.2, 13.3, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.10, 15.6, 27.12
 */
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { ApiError, TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, useAuth } from '../lib/auth'
import { resetConnectivityForTests } from '../lib/offline/connectivity'
import { OfflineProvider, useOffline, type OfflineContextValue } from '../lib/offline/OfflineProvider'
import type { QueuedEntry } from '../lib/offline/queue'
import { REPLAY_DROPPED_MESSAGE, REPLAY_INTERVAL_MS } from '../lib/offline/useReplayTriggers'
import { MemoryQueueStore } from '../lib/offline/volatileStore'
import { records, type RecordView, type SyncItem } from '../lib/records'

const DATE = '2025-03-14'
const USER_A = { id: 'user-a', email: 'a@example.com', name: 'A', profile: null }

const entry = (id: string, userId: string, ml = 200): QueuedEntry => ({
  id,
  userId,
  type: 'water',
  clientId: `c-${id}`,
  date: DATE,
  data: { ml },
  queuedAt: '2025-03-14T08:00:00.000Z',
})

let ctx: OfflineContextValue
let login: (email: string, password: string) => Promise<void>
function Probe() {
  ctx = useOffline()
  login = useAuth().login
  return <p data-testid="count">{ctx.waitingCount}</p>
}

function renderWith(store: MemoryQueueStore) {
  render(
    <AuthProvider>
      <ToastProvider>
        <OfflineProvider store={store}>
          <Probe />
        </OfflineProvider>
      </ToastProvider>
    </AuthProvider>,
  )
}

/** Lets every pending store promise, Replay, and React update finish (setTimeout stays real). */
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
  }
}

const count = () => screen.getByTestId('count').textContent

let sync: MockInstance<typeof records.sync>
const confirmNone = async () => ({ records: [] as RecordView[] })
const confirmAll = async (items: SyncItem[]) => ({
  records: items.map((i) => ({ clientId: i.clientId })) as unknown as RecordView[],
})

let visibility: DocumentVisibilityState = 'visible'

beforeEach(() => {
  // Only the interval is faked: the 60 s trigger is driven by hand while promises and setTimeout run normally.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  resetConnectivityForTests()
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify(USER_A))
  sync = vi.spyOn(records, 'sync').mockImplementation(confirmNone)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
  resetConnectivityForTests()
})

describe('OfflineProvider replay triggers', () => {
  it("loads and replays only the signed-in user's entries", async () => {
    renderWith(new MemoryQueueStore([entry('a1', 'user-a'), entry('b1', 'user-b'), entry('a2', 'user-a')]))
    await settle()
    expect(count()).toBe('2')
    expect(ctx.entries.map((e) => e.id)).toEqual(['a1', 'a2'])
    expect(sync).toHaveBeenCalledTimes(1)
    expect(sync.mock.calls[0][0].map((i) => i.clientId)).toEqual(['c-a1', 'c-a2'])
  })

  it('starts exactly one Replay on app start', async () => {
    renderWith(new MemoryQueueStore([entry('1', 'user-a')]))
    await settle()
    expect(sync).toHaveBeenCalledTimes(1)
    await settle()
    expect(sync).toHaveBeenCalledTimes(1)
  })

  it('starts exactly one Replay on the window online event', async () => {
    renderWith(new MemoryQueueStore([entry('1', 'user-a')]))
    await settle()
    expect(sync).toHaveBeenCalledTimes(1)
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    await settle()
    expect(sync).toHaveBeenCalledTimes(2)
  })

  it('starts exactly one Replay when the page becomes visible, and none when it is hidden', async () => {
    renderWith(new MemoryQueueStore([entry('1', 'user-a')]))
    await settle()
    expect(sync).toHaveBeenCalledTimes(1)
    visibility = 'hidden'
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await settle()
    expect(sync).toHaveBeenCalledTimes(1)
    visibility = 'visible'
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await settle()
    expect(sync).toHaveBeenCalledTimes(2)
  })

  it('starts one Replay every 60 s while entries wait and stops the timer when the queue empties', async () => {
    const store = new MemoryQueueStore([entry('1', 'user-a')])
    renderWith(store)
    await settle()
    expect(sync).toHaveBeenCalledTimes(1)

    act(() => {
      vi.advanceTimersByTime(REPLAY_INTERVAL_MS - 1)
    })
    await settle()
    expect(sync).toHaveBeenCalledTimes(1)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    await settle()
    expect(sync).toHaveBeenCalledTimes(2)

    sync.mockImplementation(confirmAll)
    act(() => {
      vi.advanceTimersByTime(REPLAY_INTERVAL_MS)
    })
    await settle()
    expect(sync).toHaveBeenCalledTimes(3)
    expect(count()).toBe('0')
    expect(await store.count('user-a')).toBe(0)
    expect(vi.getTimerCount()).toBe(0)

    act(() => {
      vi.advanceTimersByTime(REPLAY_INTERVAL_MS * 3)
    })
    await settle()
    expect(sync).toHaveBeenCalledTimes(3)
  })

  it('pauses every trigger after a 401 until the same user signs in again with a new token', async () => {
    const store = new MemoryQueueStore([entry('1', 'user-a')])
    sync.mockRejectedValue(new ApiError(401, 'Unauthorized'))
    renderWith(store)
    await settle()
    expect(sync).toHaveBeenCalledTimes(1)
    expect(count()).toBe('1')

    act(() => {
      window.dispatchEvent(new Event('online'))
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(REPLAY_INTERVAL_MS * 2)
    })
    await settle()
    expect(sync).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)

    // The same user signs in again: the login response carries a new session token.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ token: 'token-2', user: USER_A }),
      })),
    )
    sync.mockImplementation(confirmAll)
    await act(async () => {
      await login('a@example.com', 'pw')
    })
    await settle()
    expect(sync).toHaveBeenCalledTimes(2)
    expect(count()).toBe('0')
    expect(await store.count('user-a')).toBe(0)
  })

  it('removes a confirmed entry from the waiting list and keeps the unconfirmed one', async () => {
    const store = new MemoryQueueStore([entry('1', 'user-a'), entry('2', 'user-a')])
    sync.mockImplementation(async () => ({ records: [{ clientId: 'c-1' }] as unknown as RecordView[] }))
    renderWith(store)
    await settle()
    expect(sync).toHaveBeenCalledTimes(1)
    expect(count()).toBe('1')
    expect(ctx.waiting('water', DATE).map((e) => e.id)).toEqual(['2'])
    expect((await store.list('user-a')).map((e) => e.id)).toEqual(['2'])
  })

  it('shows the content-free Quiet_Error for a dropped entry', async () => {
    const store = new MemoryQueueStore([entry('d1', 'user-a', 437)])
    sync.mockRejectedValue(new ApiError(400, 'Invalid ml'))
    renderWith(store)
    await settle()
    const toast = screen.getByText(REPLAY_DROPPED_MESSAGE)
    const region = toast.closest('[role="status"]')
    expect(region).not.toBeNull()
    for (const content of ['437', 'c-d1', 'd1', DATE, 'water', 'ml', 'Invalid']) {
      expect(region!.textContent).not.toContain(content)
    }
    expect(count()).toBe('0')
    expect(await store.count('user-a')).toBe(0)
  })
})
