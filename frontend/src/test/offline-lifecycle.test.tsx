/**
 * Log out and session lifecycle for the offline queue (Phase 10 task 11.13): Log out signs out directly
 * with no waiting entries and asks first when entries wait; cancel keeps the session and the entries;
 * confirm deletes only the Current_User's entries and signs out; a failed delete keeps the session; an
 * `expired` session clear keeps the stored entries but drops the in-memory list and stops Replay;
 * `clearOfflineQueue` and `onAccountDeleted` remove only the given user's entries; and after the next
 * sign-in of the same user the entries display again and replay only for that user.
 * Uses MemoryQueueStore, fake interval timers, and a `records.sync` spy so no request goes through api().
 * Validates: Requirements 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 27.12
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { AvatarMenu } from '../components/layout/AvatarMenu'
import { logoutConfirmMessage } from '../components/offline/LogoutConfirm'
import { ToastProvider } from '../components/ui/Toast'
import { clearSession, TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, useAuth } from '../lib/auth'
import { resetConnectivityForTests } from '../lib/offline/connectivity'
import { onAccountDeleted } from '../lib/offline/lifecycle'
import { OfflineProvider, useOffline, type OfflineContextValue } from '../lib/offline/OfflineProvider'
import { clearOfflineQueue, type QueuedEntry } from '../lib/offline/queue'
import { REPLAY_INTERVAL_MS } from '../lib/offline/useReplayTriggers'
import { MemoryQueueStore } from '../lib/offline/volatileStore'
import { records, type RecordView, type SyncItem } from '../lib/records'

const DATE = '2025-03-14'
const USER_A = { id: 'user-a', email: 'a@example.com', name: 'Ada Bloom', profile: null }
/** AvatarMenu's content-free Quiet_Error when the waiting logs could not be deleted. */
const CLEAR_QUEUE_ERROR = "Couldn't delete the waiting logs on this device. Please try again."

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
    <MemoryRouter initialEntries={['/']}>
      <AuthProvider>
        <ToastProvider>
          <OfflineProvider store={store}>
            <Probe />
            <Routes>
              <Route path="/" element={<AvatarMenu />} />
              <Route path="/login" element={<p>Login screen</p>} />
            </Routes>
          </OfflineProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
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
const dialog = () => screen.queryByRole('alertdialog')
const sentClientIds = () => sync.mock.calls.flatMap((call) => call[0].map((i) => i.clientId))

async function clickLogOut(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Account menu' }))
  fireEvent.click(screen.getByRole('menuitem', { name: /log out/i }))
  await settle()
}

let sync: MockInstance<typeof records.sync>
const confirmNone = async () => ({ records: [] as RecordView[] })
const confirmAll = async (items: SyncItem[]) => ({
  records: items.map((i) => ({ clientId: i.clientId })) as unknown as RecordView[],
})

beforeEach(() => {
  // Only the interval is faked: the 60 s trigger is driven by hand while promises and setTimeout run normally.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  resetConnectivityForTests()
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

describe('Log out with the offline queue', () => {
  it('signs out directly with no dialog when no entries wait for the Current_User', async () => {
    const store = new MemoryQueueStore([entry('b1', 'user-b')])
    renderWith(store)
    await settle()
    expect(count()).toBe('0')

    await clickLogOut()
    expect(dialog()).toBeNull()
    expect(screen.getByText('Login screen')).toBeInTheDocument()
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull()
    // Another user's entries are never touched by a sign-out.
    expect((await store.list('user-b')).map((e) => e.id)).toEqual(['b1'])
  })

  it('shows the confirmation with the waiting count when entries wait', async () => {
    renderWith(new MemoryQueueStore([entry('a1', 'user-a'), entry('a2', 'user-a')]))
    await settle()
    expect(count()).toBe('2')

    await clickLogOut()
    const d = screen.getByRole('alertdialog', { name: 'Sign out and delete waiting logs?' })
    expect(d).toHaveTextContent(logoutConfirmMessage(2))
    expect(screen.queryByText('Login screen')).toBeNull()
    expect(localStorage.getItem(TOKEN_KEY)).toBe('test-token')
  })

  it('keeps the session and the entries on cancel', async () => {
    const store = new MemoryQueueStore([entry('a1', 'user-a'), entry('a2', 'user-a')])
    renderWith(store)
    await settle()

    await clickLogOut()
    fireEvent.click(screen.getByRole('button', { name: /keep me signed in/i }))
    await settle()
    expect(dialog()).toBeNull()
    expect(screen.queryByText('Login screen')).toBeNull()
    expect(localStorage.getItem(TOKEN_KEY)).toBe('test-token')
    expect(ctx.userId).toBe('user-a')
    expect(count()).toBe('2')
    expect((await store.list('user-a')).map((e) => e.id)).toEqual(['a1', 'a2'])
  })

  it("deletes only the Current_User's entries on confirm and signs out", async () => {
    const store = new MemoryQueueStore([entry('a1', 'user-a'), entry('b1', 'user-b'), entry('a2', 'user-a')])
    renderWith(store)
    await settle()
    expect(count()).toBe('2')

    await clickLogOut()
    fireEvent.click(screen.getByRole('button', { name: /sign out and delete/i }))
    await settle()
    expect(dialog()).toBeNull()
    expect(screen.getByText('Login screen')).toBeInTheDocument()
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(ctx.userId).toBeNull()
    expect(count()).toBe('0')
    expect(await store.count('user-a')).toBe(0)
    expect((await store.list('user-b')).map((e) => e.id)).toEqual(['b1'])
  })

  it('keeps the session and shows the Quiet_Error when the entries cannot be deleted', async () => {
    const store = new MemoryQueueStore([entry('a1', 'user-a')])
    vi.spyOn(store, 'clear').mockRejectedValue(new Error('store unavailable'))
    renderWith(store)
    await settle()

    await clickLogOut()
    fireEvent.click(screen.getByRole('button', { name: /sign out and delete/i }))
    await settle()
    expect(screen.getByText(CLEAR_QUEUE_ERROR)).toBeInTheDocument()
    expect(dialog()).not.toBeNull()
    expect(screen.queryByText('Login screen')).toBeNull()
    expect(localStorage.getItem(TOKEN_KEY)).toBe('test-token')
    expect(count()).toBe('1')
    expect(await store.count('user-a')).toBe(1)
  })
})

describe('session clear and the next sign-in', () => {
  it('keeps stored entries after an expired clear, hides them, and stops Replay', async () => {
    const store = new MemoryQueueStore([entry('a1', 'user-a'), entry('b1', 'user-b')])
    renderWith(store)
    await settle()
    expect(count()).toBe('1')
    expect(sync).toHaveBeenCalledTimes(1)

    act(() => {
      clearSession('expired')
    })
    await settle()
    expect(count()).toBe('0')
    expect(ctx.entries).toEqual([])
    expect(ctx.waiting('water', DATE)).toEqual([])
    expect(ctx.userId).toBeNull()
    expect((await store.list('user-a')).map((e) => e.id)).toEqual(['a1'])
    expect((await store.list('user-b')).map((e) => e.id)).toEqual(['b1'])

    // No trigger starts a Replay after the clear: online event, visibility, and the 60 s timer.
    act(() => {
      window.dispatchEvent(new Event('online'))
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(REPLAY_INTERVAL_MS * 3)
    })
    await settle()
    expect(sync).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('shows and replays only the same user\'s entries after the next sign-in', async () => {
    const store = new MemoryQueueStore([entry('a1', 'user-a'), entry('b1', 'user-b'), entry('a2', 'user-a')])
    renderWith(store)
    await settle()
    expect(sync).toHaveBeenCalledTimes(1)

    act(() => {
      clearSession('expired')
    })
    await settle()
    expect(count()).toBe('0')

    // The same user signs in again: the login response carries a new session token.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ token: 'token-2', user: USER_A }),
      })),
    )
    await act(async () => {
      await login('a@example.com', 'pw')
    })
    await settle()
    expect(ctx.userId).toBe('user-a')
    expect(count()).toBe('2')
    expect(ctx.waiting('water', DATE).map((e) => e.id)).toEqual(['a1', 'a2'])
    expect(sync).toHaveBeenCalledTimes(2)
    expect(sync.mock.calls[1][0].map((i) => i.clientId)).toEqual(['c-a1', 'c-a2'])

    // The waiting entries count toward the Log out confirmation again.
    await clickLogOut()
    expect(screen.getByRole('alertdialog')).toHaveTextContent(logoutConfirmMessage(2))
    fireEvent.click(screen.getByRole('button', { name: /keep me signed in/i }))
    await settle()

    sync.mockImplementation(confirmAll)
    act(() => {
      vi.advanceTimersByTime(REPLAY_INTERVAL_MS)
    })
    await settle()
    expect(sync).toHaveBeenCalledTimes(3)
    expect(count()).toBe('0')
    expect(await store.count('user-a')).toBe(0)
    // user-b's entry is never sent and stays on the device.
    expect(sentClientIds()).not.toContain('c-b1')
    expect((await store.list('user-b')).map((e) => e.id)).toEqual(['b1'])
  })
})

describe('queue deletion hooks', () => {
  it("clearOfflineQueue removes only the given user's entries", async () => {
    const store = new MemoryQueueStore([entry('a1', 'user-a'), entry('b1', 'user-b'), entry('a2', 'user-a')])
    await clearOfflineQueue('user-a', store)
    expect(await store.count('user-a')).toBe(0)
    expect((await store.list('user-b')).map((e) => e.id)).toEqual(['b1'])
  })

  it("onAccountDeleted removes only the given user's entries", async () => {
    const store = new MemoryQueueStore([entry('a1', 'user-a'), entry('b1', 'user-b'), entry('b2', 'user-b')])
    await onAccountDeleted('user-b', store)
    expect(await store.count('user-b')).toBe(0)
    expect((await store.list('user-a')).map((e) => e.id)).toEqual(['a1'])
  })
})
