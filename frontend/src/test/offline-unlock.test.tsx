/**
 * Bunny progress and offline logs (Phase 10 task 10.16): a queued create emits no record-saved event, so
 * the Unlock_Engine (which recounts server records on that event) does not change; the event fires once
 * per entry only after replay confirms it through `records.sync`. Uses MemoryQueueStore and a spied sync.
 * Validates: Requirements 13.5
 */
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider } from '../lib/auth'
import { onRecordSaved } from '../lib/bunny/activity'
import { reportNetworkFailure, resetConnectivityForTests } from '../lib/offline/connectivity'
import { createMaybeOffline } from '../lib/offline/offlineCreate'
import { OfflineProvider } from '../lib/offline/OfflineProvider'
import { MemoryQueueStore } from '../lib/offline/volatileStore'
import { records, type RecordView, type SyncItem } from '../lib/records'

const DATE = '2025-03-14'
const USER_A = { id: 'user-a', email: 'a@example.com', name: 'A', profile: null }

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
  }
}

let sync: MockInstance<typeof records.sync>
let create: MockInstance<typeof records.create>
let seen: string[]
let off: () => void

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  resetConnectivityForTests()
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify(USER_A))
  sync = vi.spyOn(records, 'sync').mockImplementation(async () => ({ records: [] as RecordView[] }))
  create = vi.spyOn(records, 'create')
  seen = []
  off = onRecordSaved((t) => seen.push(t))
})

afterEach(() => {
  off()
  vi.useRealTimers()
  vi.restoreAllMocks()
  localStorage.clear()
  resetConnectivityForTests()
})

describe('offline logs and Bunny progress', () => {
  it('emits nothing at queue time and one event per entry only after replay confirms it', async () => {
    const store = new MemoryQueueStore()
    reportNetworkFailure()
    const queued = await createMaybeOffline(store, 'user-a', 'water', DATE, { ml: 250 })
    const queued2 = await createMaybeOffline(store, 'user-a', 'meal', DATE, { mealType: 'breakfast', name: 'Oats', kcal: 300 })
    expect(queued.kind).toBe('queued')
    expect(queued2.kind).toBe('queued')
    expect(create).not.toHaveBeenCalled()
    expect(seen).toEqual([])

    render(
      <AuthProvider>
        <ToastProvider>
          <OfflineProvider store={store}>
            <p>app</p>
          </OfflineProvider>
        </ToastProvider>
      </AuthProvider>,
    )
    await settle()
    // Still offline: no replay, no event, entries stay queued.
    expect(sync).not.toHaveBeenCalled()
    expect(seen).toEqual([])
    expect(await store.count('user-a')).toBe(2)

    // Back online but the server confirms nothing yet: still no event.
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    await settle()
    expect(sync).toHaveBeenCalledTimes(1)
    expect(seen).toEqual([])
    expect(await store.count('user-a')).toBe(2)

    // The server confirms both entries: one event per confirmed entry.
    sync.mockImplementation(async (items: SyncItem[]) => ({
      records: items.map((i) => ({ clientId: i.clientId })) as unknown as RecordView[],
    }))
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    await settle()
    expect(sync).toHaveBeenCalledTimes(2)
    expect([...seen].sort()).toEqual(['meal', 'water'])
    expect(await store.count('user-a')).toBe(0)

    // Nothing left to confirm: no further events.
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    await settle()
    expect(seen).toHaveLength(2)
  })
})
