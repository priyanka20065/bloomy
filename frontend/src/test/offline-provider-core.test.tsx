/**
 * OfflineProvider core (Phase 10 task 10.6): per-user loading, createOffline, Quiet_Error on rejection,
 * and clearing the in-memory list on sign-out. Replay triggers are covered by task 10.8.
 * Validates: Requirements 12.8, 12.9, 13.2, 15.6
 */
import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, useAuth } from '../lib/auth'
import { reportNetworkFailure, resetConnectivityForTests } from '../lib/offline/connectivity'
import { OfflineProvider, useOffline, type OfflineContextValue } from '../lib/offline/OfflineProvider'
import type { QueuedEntry, QueueStore } from '../lib/offline/queue'
import { MemoryQueueStore } from '../lib/offline/volatileStore'

const DATE = '2025-03-14'
const entry = (id: string, userId: string, date = DATE): QueuedEntry => ({
  id,
  userId,
  type: 'water',
  clientId: `c-${id}`,
  date,
  data: { ml: 200 },
  queuedAt: '2025-03-14T08:00:00.000Z',
})

let ctx: OfflineContextValue
let logout: () => void
function Probe() {
  ctx = useOffline()
  logout = useAuth().logout
  return <p data-testid="count">{ctx.waitingCount}:{ctx.waiting('water', DATE).length}</p>
}

function renderWith(store: QueueStore | null) {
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

beforeEach(() => {
  resetConnectivityForTests()
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify({ id: 'user-a', email: 'a@example.com', name: 'A', profile: null }))
})

afterEach(() => {
  localStorage.clear()
  resetConnectivityForTests()
  vi.restoreAllMocks()
})

describe('OfflineProvider', () => {
  it("loads only the signed-in user's entries and filters by type and date", async () => {
    renderWith(new MemoryQueueStore([entry('1', 'user-a'), entry('2', 'user-b'), entry('3', 'user-a', '2025-03-15')]))
    await waitFor(() => expect(screen.getByTestId('count').textContent).toBe('2:1'))
    expect(ctx.entries.every((e) => e.userId === 'user-a')).toBe(true)
  })

  it('queues an offline create and shows it as waiting', async () => {
    const store = new MemoryQueueStore()
    renderWith(store)
    await waitFor(() => expect(ctx.storeReady).toBe(true))
    reportNetworkFailure()
    let kind = ''
    await act(async () => {
      kind = (await ctx.createOffline('water', DATE, { ml: 250 })).kind
    })
    expect(kind).toBe('queued')
    expect(screen.getByTestId('count').textContent).toBe('1:1')
    expect(await store.count('user-a')).toBe(1)
  })

  it('returns the rejection and shows a content-free Quiet_Error when IndexedDB is unavailable', async () => {
    renderWith(null)
    reportNetworkFailure()
    let result: Awaited<ReturnType<OfflineContextValue['createOffline']>> | undefined
    await act(async () => {
      result = await ctx.createOffline('water', DATE, { ml: 250 })
    })
    expect(result).toEqual({ kind: 'rejected', reason: 'unavailable', error: undefined })
    const toast = await screen.findByText("Couldn't save this log on this device. Please try again.")
    expect(toast.textContent).not.toContain('250')
  })

  it('clears the in-memory list on sign-out but keeps the stored entries', async () => {
    const store = new MemoryQueueStore([entry('1', 'user-a')])
    renderWith(store)
    await waitFor(() => expect(screen.getByTestId('count').textContent).toBe('1:1'))
    act(() => logout())
    expect(screen.getByTestId('count').textContent).toBe('0:0')
    expect(await store.count('user-a')).toBe(1)
  })
})
