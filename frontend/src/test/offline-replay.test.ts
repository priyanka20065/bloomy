import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../lib/api'
import { MemoryQueueStore } from '../lib/offline/volatileStore'
import type { QueuedEntry } from '../lib/offline/queue'
import {
  isReplayRunning,
  replay,
  REPLAY_BATCH_SIZE,
  type ReplayStopReason,
  type ReplaySync,
} from '../lib/offline/replay'
import type { SyncItem } from '../lib/records'

const USER = 'user-a'
const OTHER = 'user-b'
const DATE = '2025-03-14'

const entry = (n: number, userId = USER, date: string | null = DATE): QueuedEntry => ({
  id: `${userId}-e${n}`,
  userId,
  type: 'water',
  clientId: `${userId}-c${n}`,
  date,
  data: { ml: 250 },
  queuedAt: '2025-03-14T08:00:00.000Z',
})

const entries = (count: number, userId = USER): QueuedEntry[] => Array.from({ length: count }, (_, i) => entry(i, userId))

/** The SyncItem the replay must send for an entry: original type, clientId, data, and date when stored. */
const itemOf = (e: QueuedEntry): SyncItem =>
  e.date === null
    ? { type: e.type, clientId: e.clientId, data: e.data }
    : { type: e.type, clientId: e.clientId, data: e.data, date: e.date }

const confirmAll = (items: SyncItem[]) => ({ records: items.map((i) => ({ clientId: i.clientId })) })

/** A fake Sync_API that records every request it receives. */
function fakeSync(impl: (items: SyncItem[], call: number) => ReturnType<ReplaySync> | Awaited<ReturnType<ReplaySync>>) {
  const calls: SyncItem[][] = []
  const sync: ReplaySync = async (items) => {
    calls.push(structuredClone(items))
    return impl(items, calls.length)
  }
  return { calls, sync }
}

describe('offline replay', () => {
  it('sends 60 entries as batches of 25, 25, and 10 with their original fields, removing each', async () => {
    const seed = entries(60)
    const store = new MemoryQueueStore(seed)
    const { calls, sync } = fakeSync(confirmAll)
    const onRemoved = vi.fn()

    const result = await replay(store, USER, sync, { onRemoved })

    expect(REPLAY_BATCH_SIZE).toBe(25)
    expect(calls.map((c) => c.length)).toEqual([25, 25, 10])
    expect(calls.flat()).toEqual(seed.map(itemOf))
    expect(result).toEqual({ sent: 60, confirmed: 60, dropped: 0 })
    expect(await store.count(USER)).toBe(0)
    expect(onRemoved).toHaveBeenCalledTimes(60)
    expect(onRemoved.mock.calls.map(([e]) => e)).toEqual(seed)
  })

  it('omits the date from a sent item when the entry has none', async () => {
    const seed = [entry(0, USER, null), entry(1)]
    const { calls, sync } = fakeSync(confirmAll)

    await replay(new MemoryQueueStore(seed), USER, sync)

    const [undated, dated] = calls[0]
    expect(Object.keys(undated).sort()).toEqual(['clientId', 'data', 'type'])
    expect(undated).toEqual({ type: 'water', clientId: `${USER}-c0`, data: { ml: 250 } })
    expect(dated).toEqual(itemOf(seed[1]))
  })

  it('isolates the single rejected entry of a 400 batch, drops it, and confirms the rest', async () => {
    const seed = entries(5)
    const bad = seed[2]
    const store = new MemoryQueueStore(seed)
    const removeById = vi.spyOn(store, 'removeById')
    const { sync } = fakeSync((items) => {
      if (items.some((i) => i.clientId === bad.clientId)) throw new ApiError(400, 'Bad request')
      return confirmAll(items)
    })
    const onRemoved = vi.fn()
    const onDropped = vi.fn()

    const result = await replay(store, USER, sync, { onRemoved, onDropped })

    expect(result.dropped).toBe(1)
    expect(result.confirmed).toBe(4)
    expect(result.stopped).toBeUndefined()
    expect(removeById).toHaveBeenCalledTimes(1)
    expect(removeById).toHaveBeenCalledWith(USER, bad.id)
    expect(onDropped).toHaveBeenCalledTimes(1)
    expect(onDropped).toHaveBeenCalledWith(bad)
    expect(onRemoved.mock.calls.map(([e]) => e.clientId).sort()).toEqual(
      seed.filter((e) => e !== bad).map((e) => e.clientId).sort(),
    )
    expect(await store.count(USER)).toBe(0)
  })

  it.each<[string, () => unknown, ReplayStopReason]>([
    ['a thrown TypeError', () => new TypeError('Failed to fetch'), 'network'],
    ['an ApiError with status 0', () => new ApiError(0, 'Network error'), 'network'],
    ['a 503', () => new ApiError(503, 'Unavailable'), 'server'],
    ['a 429', () => new ApiError(429, 'Too many requests'), 'rate-limited'],
    ['a 401', () => new ApiError(401, 'Unauthorized'), 'auth'],
  ])('keeps every unconfirmed entry and stops on %s', async (_label, error, reason) => {
    const store = new MemoryQueueStore(entries(30))
    const { calls, sync } = fakeSync((items, call) => {
      if (call === 2) throw error()
      return confirmAll(items)
    })
    const onRemoved = vi.fn()
    const onDropped = vi.fn()
    const onAuthRequired = vi.fn()

    const result = await replay(store, USER, sync, { onRemoved, onDropped, onAuthRequired })

    expect(calls).toHaveLength(2)
    expect(result.stopped).toBe(reason)
    expect(result.confirmed).toBe(25)
    expect(result.dropped).toBe(0)
    expect(onRemoved).toHaveBeenCalledTimes(25)
    expect(onDropped).not.toHaveBeenCalled()
    expect((await store.list(USER)).map((e) => e.clientId)).toEqual(entries(30).slice(25).map((e) => e.clientId))
    expect(onAuthRequired).toHaveBeenCalledTimes(reason === 'auth' ? 1 : 0)
  })

  it('stops as network without sending anything when isOnline() is false', async () => {
    const store = new MemoryQueueStore(entries(3))
    const { calls, sync } = fakeSync(confirmAll)

    const result = await replay(store, USER, sync, { isOnline: () => false })

    expect(calls).toHaveLength(0)
    expect(result).toEqual({ sent: 0, confirmed: 0, dropped: 0, stopped: 'network' })
    expect(await store.count(USER)).toBe(3)
  })

  it('ignores a second call while a replay is already running in this tab', async () => {
    const store = new MemoryQueueStore(entries(3))
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const { calls, sync } = fakeSync(async (items) => {
      await gate
      return confirmAll(items)
    })

    const first = replay(store, USER, sync)
    expect(isReplayRunning()).toBe(true)
    const second = await replay(store, USER, sync)
    expect(second).toEqual({ sent: 0, confirmed: 0, dropped: 0, skipped: true })

    release()
    expect(await first).toEqual({ sent: 3, confirmed: 3, dropped: 0 })
    expect(calls).toHaveLength(1)
    expect(isReplayRunning()).toBe(false)
  })

  it("leaves another user's entries untouched", async () => {
    const mine = entries(3)
    const theirs = entries(2, OTHER)
    const store = new MemoryQueueStore([mine[0], theirs[0], mine[1], theirs[1], mine[2]])
    const { calls, sync } = fakeSync(confirmAll)

    const result = await replay(store, USER, sync)

    expect(calls.flat()).toEqual(mine.map(itemOf))
    expect(result.confirmed).toBe(3)
    expect(await store.count(USER)).toBe(0)
    expect(await store.list(OTHER)).toEqual(theirs)
  })

  it('keeps an entry whose clientId is missing from the sync response', async () => {
    const seed = entries(3)
    const store = new MemoryQueueStore(seed)
    const { sync } = fakeSync((items) => confirmAll(items.filter((i) => i.clientId !== seed[1].clientId)))
    const onRemoved = vi.fn()

    const result = await replay(store, USER, sync, { onRemoved })

    expect(result).toEqual({ sent: 3, confirmed: 2, dropped: 0 })
    expect(onRemoved).toHaveBeenCalledTimes(2)
    expect(await store.list(USER)).toEqual([seed[1]])
  })
})
