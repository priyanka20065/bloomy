/**
 * Offline create path (Phase 10 task 10.5): `createMaybeOffline` with a stubbed `records.create`.
 * Validates: Requirements 12.1, 12.2, 12.3, 12.6, 12.8, 12.9, 27.11
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../lib/api'
import { reportNetworkFailure, resetConnectivityForTests, getConnectivity } from '../lib/offline/connectivity'
import { createMaybeOffline, isNetworkFailure } from '../lib/offline/offlineCreate'
import { MAX_QUEUE_PER_USER, type QueuedEntry } from '../lib/offline/queue'
import { MemoryQueueStore } from '../lib/offline/volatileStore'
import { records, type RecordInput, type RecordView } from '../lib/records'

const USER = 'user-a'
const DATE = '2025-03-14'
const WATER = { ml: 250 }

/** Echoes the request back as the saved record, the way the Record API does. */
const echoCreate = async <T,>(type: string, input: RecordInput<T>): Promise<RecordView<T>> => ({
  id: 'rec-1',
  type,
  clientId: input.clientId ?? null,
  date: input.date ?? null,
  data: input.data,
  createdAt: '2025-03-14T08:00:00.000Z',
  updatedAt: '2025-03-14T08:00:00.000Z',
})

const seeded = (count: number): QueuedEntry[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `e${i}`,
    userId: USER,
    type: 'water',
    clientId: `c${i}`,
    date: DATE,
    data: { ml: 100 },
    queuedAt: '2025-03-14T08:00:00.000Z',
  }))

beforeEach(() => {
  resetConnectivityForTests()
})

afterEach(() => {
  vi.restoreAllMocks()
  resetConnectivityForTests()
})

describe('createMaybeOffline', () => {
  it('saves online through records.create and queues nothing', async () => {
    const create = vi.spyOn(records, 'create').mockImplementation(echoCreate)
    const store = new MemoryQueueStore()
    expect(getConnectivity()).toBe('online')

    const result = await createMaybeOffline(store, USER, 'water', DATE, WATER)

    expect(result.kind).toBe('saved')
    expect(create).toHaveBeenCalledTimes(1)
    const [type, input] = create.mock.calls[0]
    expect(type).toBe('water')
    expect(input).toEqual({ clientId: expect.any(String), date: DATE, data: WATER })
    if (result.kind === 'saved') {
      expect(result.record.data).toEqual(WATER)
      expect(result.record.clientId).toBe(input.clientId)
    }
    expect(await store.count(USER)).toBe(0)
  })

  it('queues without any request while offline', async () => {
    const create = vi.spyOn(records, 'create').mockImplementation(echoCreate)
    const store = new MemoryQueueStore()
    reportNetworkFailure()
    expect(getConnectivity()).toBe('offline')

    const result = await createMaybeOffline(store, USER, 'water', DATE, WATER)

    expect(result.kind).toBe('queued')
    expect(create).not.toHaveBeenCalled()
    const [entry] = await store.list(USER)
    expect(await store.count(USER)).toBe(1)
    expect(entry).toMatchObject({ userId: USER, type: 'water', date: DATE, data: WATER })
    if (result.kind === 'queued') {
      expect(result.type).toBe('water')
      expect(entry.clientId).toBe(result.clientId)
    }
  })

  it.each([
    ['ApiError status 0', new ApiError(0, 'Network unreachable')],
    ['fetch TypeError', new TypeError('Failed to fetch')],
  ])('queues a Network_Failure (%s) with the clientId the online attempt used', async (_label, failure) => {
    const create = vi.spyOn(records, 'create').mockRejectedValue(failure)
    const store = new MemoryQueueStore()

    const result = await createMaybeOffline(store, USER, 'water', DATE, WATER)

    expect(create).toHaveBeenCalledTimes(1)
    const sentClientId = create.mock.calls[0][1].clientId
    expect(sentClientId).toEqual(expect.any(String))
    expect(result).toEqual({ kind: 'queued', type: 'water', clientId: sentClientId })
    const queued = await store.list(USER)
    expect(queued).toHaveLength(1)
    expect(queued[0].clientId).toBe(sentClientId)
  })

  it.each([400, 500])('does not queue an HTTP %i response and returns it as a server rejection', async (status) => {
    const failure = new ApiError(status, 'Request failed')
    vi.spyOn(records, 'create').mockRejectedValue(failure)
    const store = new MemoryQueueStore()

    const result = await createMaybeOffline(store, USER, 'water', DATE, WATER)

    expect(result).toEqual({ kind: 'rejected', reason: 'server', error: failure })
    expect(await store.count(USER)).toBe(0)
  })

  it('rejects with reason full when the user already has the maximum queued entries', async () => {
    vi.spyOn(records, 'create').mockImplementation(echoCreate)
    const store = new MemoryQueueStore(seeded(MAX_QUEUE_PER_USER))
    reportNetworkFailure()

    const result = await createMaybeOffline(store, USER, 'water', DATE, WATER)

    expect(result).toMatchObject({ kind: 'rejected', reason: 'full' })
    expect(await store.count(USER)).toBe(MAX_QUEUE_PER_USER)
  })

  it('rejects with reason unavailable when there is no store, offline or after a Network_Failure', async () => {
    const failure = new ApiError(0, 'Network unreachable')
    const create = vi.spyOn(records, 'create').mockRejectedValue(failure)

    expect(await createMaybeOffline(null, USER, 'water', DATE, WATER)).toEqual({
      kind: 'rejected',
      reason: 'unavailable',
      error: failure,
    })
    expect(create).toHaveBeenCalledTimes(1)

    reportNetworkFailure()
    expect(await createMaybeOffline(null, USER, 'water', DATE, WATER)).toMatchObject({
      kind: 'rejected',
      reason: 'unavailable',
    })
    expect(create).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['online', false],
    ['offline', true],
  ])('rejects an excluded type with reason type and sends nothing (%s)', async (_label, offline) => {
    const create = vi.spyOn(records, 'create').mockImplementation(echoCreate)
    const store = new MemoryQueueStore()
    if (offline) reportNetworkFailure()

    const result = await createMaybeOffline(store, USER, 'steps_log', DATE, { steps: 4000 })

    expect(result).toEqual({ kind: 'rejected', reason: 'type' })
    expect(create).not.toHaveBeenCalled()
    expect(await store.count(USER)).toBe(0)
  })
})

describe('isNetworkFailure', () => {
  it('is true only for a request that got no HTTP response', () => {
    expect(isNetworkFailure(new ApiError(0, 'x'))).toBe(true)
    expect(isNetworkFailure(new TypeError('Failed to fetch'))).toBe(true)
    expect(isNetworkFailure(new ApiError(400, 'x'))).toBe(false)
    expect(isNetworkFailure(new ApiError(500, 'x'))).toBe(false)
    expect(isNetworkFailure(new Error('x'))).toBe(false)
  })
})
