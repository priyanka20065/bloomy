import { afterEach, describe, expect, it } from 'vitest'
import { MemoryQueueStore } from '../lib/offline/volatileStore'
import {
  ALLOWED_OFFLINE_TYPES,
  clearOfflineQueue,
  enqueue,
  MAX_QUEUE_PER_USER,
  setDefaultQueueStoreOpener,
  type AllowedOfflineType,
  type QueuedEntry,
} from '../lib/offline/queue'

const DATE = '2025-03-14'

/** One payload per allowed type that passes the same builder the online create path uses. */
const VALID: Record<AllowedOfflineType, Record<string, unknown>> = {
  water: { ml: 250 },
  meal: { mealType: 'lunch', name: 'Lentil soup', kcal: 320 },
  mood_log: { mood: 'happy', intensity: 4, tags: ['grateful'] },
  activity_log: { category: 'walking', name: 'Evening walk', durationMin: 30, intensity: 'light' },
}

/** One payload per allowed type that its builder rejects. */
const INVALID: Record<AllowedOfflineType, Record<string, unknown>> = {
  water: { ml: 0 },
  meal: { name: 'No meal type', kcal: 100 },
  mood_log: { mood: 'not-a-mood' },
  activity_log: { category: 'walking', name: 'Too long', durationMin: 601 },
}

const EXCLUDED = ['medicine', 'medicine_log', 'vault_item', 'appointment', 'voice_entry', 'planner_note']

let n = 0
const cid = () => `client-${++n}`

const seedEntry = (userId: string, clientId: string): QueuedEntry => ({
  id: `seed-${clientId}`,
  userId,
  type: 'water',
  clientId,
  date: DATE,
  data: { ml: 100 },
  queuedAt: '2025-03-14T08:00:00.000Z',
})

afterEach(() => {
  setDefaultQueueStoreOpener(null)
})

describe('enqueue allowed types', () => {
  it.each(ALLOWED_OFFLINE_TYPES.map((t) => [t]))('queues a valid %s entry with its original clientId', async (type) => {
    const store = new MemoryQueueStore()
    const clientId = cid()
    expect(await enqueue(store, 'u1', type, clientId, DATE, VALID[type])).toBe('queued')
    const [entry] = await store.list('u1')
    expect(entry).toMatchObject({ userId: 'u1', type, clientId, date: DATE })
    expect(entry.id).toBeTruthy()
    expect(Number.isNaN(Date.parse(entry.queuedAt))).toBe(false)
    expect(await store.count('u1')).toBe(1)
  })

  it('stores the mood builder output rather than the raw input', async () => {
    const store = new MemoryQueueStore()
    await enqueue(store, 'u1', 'mood_log', cid(), DATE, { mood: 'calm', note: '  steady  ', intensity: 9 })
    const [entry] = await store.list('u1')
    expect(entry.data).toEqual({ mood: 'calm', note: 'steady' })
  })

  it('accepts water with a null date', async () => {
    const store = new MemoryQueueStore()
    expect(await enqueue(store, 'u1', 'water', cid(), null, { ml: 250 })).toBe('queued')
  })
})

describe('enqueue rejections', () => {
  it.each(EXCLUDED.map((t) => [t]))('rejects the excluded type %s and stores nothing', async (type) => {
    const store = new MemoryQueueStore()
    expect(await enqueue(store, 'u1', type, cid(), DATE, { anything: true })).toBe('rejected-type')
    expect(await store.count('u1')).toBe(0)
  })

  it.each(ALLOWED_OFFLINE_TYPES.map((t) => [t]))('rejects invalid %s data and stores nothing', async (type) => {
    const store = new MemoryQueueStore()
    expect(await enqueue(store, 'u1', type, cid(), DATE, INVALID[type])).toBe('rejected-invalid')
    expect(await store.count('u1')).toBe(0)
  })

  it('rejects non-object data and a missing or bad date where one is required', async () => {
    const store = new MemoryQueueStore()
    expect(await enqueue(store, 'u1', 'water', cid(), DATE, null)).toBe('rejected-invalid')
    expect(await enqueue(store, 'u1', 'water', cid(), DATE, [250])).toBe('rejected-invalid')
    expect(await enqueue(store, 'u1', 'meal', cid(), null, VALID.meal)).toBe('rejected-invalid')
    expect(await enqueue(store, 'u1', 'mood_log', cid(), '2025-02-30', VALID.mood_log)).toBe('rejected-invalid')
    expect(await store.count('u1')).toBe(0)
  })

  it('rejects an empty or over-96-character clientId and accepts exactly 96', async () => {
    const store = new MemoryQueueStore()
    expect(await enqueue(store, 'u1', 'water', '', DATE, VALID.water)).toBe('rejected-invalid')
    expect(await enqueue(store, 'u1', 'water', 'x'.repeat(97), DATE, VALID.water)).toBe('rejected-invalid')
    expect(await store.count('u1')).toBe(0)
    expect(await enqueue(store, 'u1', 'water', 'x'.repeat(96), DATE, VALID.water)).toBe('queued')
  })

  it('queues the 200th entry, rejects the 201st as full, and still lets another user queue', async () => {
    const seed = Array.from({ length: MAX_QUEUE_PER_USER - 1 }, (_, i) => seedEntry('u1', `seed-${i}`))
    const store = new MemoryQueueStore(seed)
    expect(await store.count('u1')).toBe(199)
    expect(await enqueue(store, 'u1', 'water', cid(), DATE, VALID.water)).toBe('queued')
    expect(await store.count('u1')).toBe(200)
    expect(await enqueue(store, 'u1', 'meal', cid(), DATE, VALID.meal)).toBe('rejected-full')
    expect(await store.count('u1')).toBe(200)
    expect(await enqueue(store, 'u2', 'water', cid(), DATE, VALID.water)).toBe('queued')
    expect(await store.count('u2')).toBe(1)
  })

  it('never passes the cap when enqueues for one user run concurrently', async () => {
    const seed = Array.from({ length: MAX_QUEUE_PER_USER - 2 }, (_, i) => seedEntry('u1', `seed-${i}`))
    const store = new MemoryQueueStore(seed)
    const results = await Promise.all(
      Array.from({ length: 5 }, () => enqueue(store, 'u1', 'water', cid(), DATE, VALID.water)),
    )
    expect(results.filter((r) => r === 'queued')).toHaveLength(2)
    expect(results.filter((r) => r === 'rejected-full')).toHaveLength(3)
    expect(await store.count('u1')).toBe(MAX_QUEUE_PER_USER)
  })
})

describe('user scoping', () => {
  it('list, count, and clear only see that user', async () => {
    const store = new MemoryQueueStore()
    await enqueue(store, 'u1', 'water', 'a1', DATE, VALID.water)
    await enqueue(store, 'u2', 'meal', 'b1', DATE, VALID.meal)
    await enqueue(store, 'u1', 'mood_log', 'a2', DATE, VALID.mood_log)

    expect((await store.list('u1')).map((e) => e.clientId)).toEqual(['a1', 'a2'])
    expect((await store.list('u2')).map((e) => e.clientId)).toEqual(['b1'])
    expect(await store.count('u1')).toBe(2)
    expect(await store.count('u3')).toBe(0)

    await store.clear('u1')
    expect(await store.count('u1')).toBe(0)
    expect((await store.list('u2')).map((e) => e.clientId)).toEqual(['b1'])
  })
})

describe('clearOfflineQueue', () => {
  it('deletes only the given user entries from a passed store', async () => {
    const store = new MemoryQueueStore([seedEntry('u1', 'a'), seedEntry('u2', 'b'), seedEntry('u1', 'c')])
    await clearOfflineQueue('u1', store)
    expect(await store.count('u1')).toBe(0)
    expect((await store.list('u2')).map((e) => e.clientId)).toEqual(['b'])
  })

  it('throws when no store is passed and no opener is registered', async () => {
    setDefaultQueueStoreOpener(null)
    await expect(clearOfflineQueue('u1')).rejects.toThrow('No offline queue store is registered')
  })

  it('uses the registered default opener, sync or async, when no store is passed', async () => {
    const store = new MemoryQueueStore([seedEntry('u1', 'a'), seedEntry('u2', 'b')])
    setDefaultQueueStoreOpener(() => store)
    await clearOfflineQueue('u1')
    expect(await store.count('u1')).toBe(0)
    expect(await store.count('u2')).toBe(1)

    setDefaultQueueStoreOpener(async () => store)
    await clearOfflineQueue('u2')
    expect(await store.count('u2')).toBe(0)
  })
})
