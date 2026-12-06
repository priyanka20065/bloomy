// Feature: phase-10-polish-release, Property 10: Replay batches in order and isolates rejected entries by bisection
/**
 * For any queue and any subset of entries the Sync_API rejects with HTTP 400, replay sends entries in
 * queue order in batches of at most 25, removes exactly the entries whose clientId the server confirms,
 * and bisects a 400 batch until it removes exactly the rejected entries and keeps every other entry;
 * a Network_Failure, 5xx, 429, or 401 keeps every unconfirmed entry.
 *
 * **Validates: Requirements 14.5, 14.7, 14.8, 14.9, 14.10, 14.11, 14.12**
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../lib/api'
import { MemoryQueueStore } from '../lib/offline/volatileStore'
import type { QueuedEntry } from '../lib/offline/queue'
import { replay, REPLAY_BATCH_SIZE, type ReplayStopReason, type ReplaySync } from '../lib/offline/replay'
import type { SyncItem } from '../lib/records'

const RUNS = { numRuns: 100 }
const USER = 'user-a'
const OTHER = 'user-b'

const makeEntry = (n: number, userId: string, dated: boolean): QueuedEntry => ({
  id: `${userId}-id-${n}`,
  userId,
  type: 'water',
  clientId: `${userId}-client-${n}`,
  date: dated ? '2025-03-14' : null,
  data: { ml: 100 + n },
  queuedAt: '2025-03-14T08:00:00.000Z',
})

const itemOf = (e: QueuedEntry): SyncItem =>
  e.date === null
    ? { type: e.type, clientId: e.clientId, data: e.data }
    : { type: e.type, clientId: e.clientId, data: e.data, date: e.date }

/**
 * A queue of 0–120 entries for USER interleaved with a few for OTHER, plus a flag per USER entry
 * marking it as one the Sync_API rejects with 400 (biased so many runs have no invalid entries).
 */
const scenarioArb = fc
  .record({
    mine: fc.array(fc.record({ dated: fc.boolean(), invalid: fc.boolean() }), { maxLength: 120 }),
    noInvalid: fc.boolean(),
    theirs: fc.array(fc.record({ dated: fc.boolean(), at: fc.nat() }), { maxLength: 8 }),
  })
  .map(({ mine, noInvalid, theirs }) => {
    const myEntries = mine.map((m, i) => makeEntry(i, USER, m.dated))
    const invalid = new Set(noInvalid ? [] : myEntries.filter((_, i) => mine[i].invalid).map((e) => e.clientId))
    const seed = [...myEntries]
    theirs.forEach((t, i) => seed.splice(t.at % (seed.length + 1), 0, makeEntry(i, OTHER, t.dated)))
    // The other user's entries in their stored (seed) order.
    const otherEntries = seed.filter((e) => e.userId === OTHER)
    return { myEntries, otherEntries, invalid, seed }
  })

/** A fake Sync_API: 400 for any batch holding an invalid clientId, otherwise confirms every item. */
function fakeSync(invalid: Set<string>, failAt?: { call: number; error: () => unknown }) {
  const calls: SyncItem[][] = []
  const confirmedByServer = new Set<string>()
  const sync: ReplaySync = async (items) => {
    calls.push(structuredClone(items))
    if (failAt && calls.length === failAt.call) throw failAt.error()
    if (items.some((i) => invalid.has(i.clientId))) throw new ApiError(400, 'Bad request')
    for (const i of items) confirmedByServer.add(i.clientId)
    return { records: items.map((i) => ({ clientId: i.clientId })) }
  }
  return { calls, sync, confirmedByServer }
}

const firstSendOrder = (calls: SyncItem[][]): string[] => {
  const seen = new Set<string>()
  const order: string[] = []
  for (const item of calls.flat()) {
    if (!seen.has(item.clientId)) {
      seen.add(item.clientId)
      order.push(item.clientId)
    }
  }
  return order
}

describe('Property 10: replay batching and bisection', () => {
  it('sends in queue order in batches of at most 25 and drops exactly the rejected entries', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ myEntries, otherEntries, invalid, seed }) => {
        const store = new MemoryQueueStore(seed)
        const { calls, sync } = fakeSync(invalid)
        const removed: string[] = []
        const dropped: string[] = []

        const result = await replay(store, USER, sync, {
          onRemoved: (e) => removed.push(e.clientId),
          onDropped: (e) => dropped.push(e.clientId),
        })

        const byClientId = new Map(myEntries.map((e) => [e.clientId, e]))
        const valid = myEntries.filter((e) => !invalid.has(e.clientId)).map((e) => e.clientId)
        const rejected = myEntries.filter((e) => invalid.has(e.clientId)).map((e) => e.clientId)

        // Batches of at most 25, never empty, holding only this user's entries with their original fields.
        for (const batch of calls) {
          expect(batch.length).toBeGreaterThan(0)
          expect(batch.length).toBeLessThanOrEqual(REPLAY_BATCH_SIZE)
          for (const item of batch) expect(item).toEqual(itemOf(byClientId.get(item.clientId)!))
        }
        // The first send of each entry follows queue order.
        expect(firstSendOrder(calls)).toEqual(myEntries.map((e) => e.clientId))

        // Exactly the rejected entries are dropped, once each; exactly the valid ones are confirmed.
        expect([...dropped].sort()).toEqual([...rejected].sort())
        expect(new Set(dropped).size).toBe(dropped.length)
        expect([...removed].sort()).toEqual([...valid].sort())
        expect(new Set(removed).size).toBe(removed.length)
        expect(removed.filter((c) => dropped.includes(c))).toEqual([])

        expect(result.confirmed).toBe(valid.length)
        expect(result.dropped).toBe(rejected.length)
        expect(result.stopped).toBeUndefined()
        expect(result.sent).toBe(calls.flat().length)
        expect(await store.count(USER)).toBe(0)
        expect(await store.list(OTHER)).toEqual(otherEntries)

        if (invalid.size === 0) expect(calls.length).toBe(Math.ceil(myEntries.length / REPLAY_BATCH_SIZE))
      }),
      RUNS,
    )
  }, 30_000)

  it('keeps every unconfirmed entry when a request fails with a network error, 5xx, 429, or 401', async () => {
    const failures: ReadonlyArray<[ReplayStopReason, () => unknown]> = [
      ['network', () => new TypeError('Failed to fetch')],
      ['network', () => new ApiError(0, 'Network error')],
      ['server', () => new ApiError(500, 'Server error')],
      ['server', () => new ApiError(503, 'Unavailable')],
      ['rate-limited', () => new ApiError(429, 'Too many requests')],
      ['auth', () => new ApiError(401, 'Unauthorized')],
    ]
    await fc.assert(
      fc.asyncProperty(
        scenarioArb,
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 0, max: failures.length - 1 }),
        async ({ myEntries, otherEntries, invalid, seed }, failCall, which) => {
          const [reason, error] = failures[which]
          const store = new MemoryQueueStore(seed)
          const { calls, sync, confirmedByServer } = fakeSync(invalid, { call: failCall, error })
          const removed: string[] = []
          const dropped: string[] = []
          let authCalls = 0

          const result = await replay(store, USER, sync, {
            onRemoved: (e) => removed.push(e.clientId),
            onDropped: (e) => dropped.push(e.clientId),
            onAuthRequired: () => (authCalls += 1),
          })

          const failed = calls.length >= failCall
          // Replay stops at the failing request and sends nothing after it.
          expect(calls.length).toBeLessThanOrEqual(failCall)
          expect(result.stopped).toBe(failed ? reason : undefined)
          expect(authCalls).toBe(failed && reason === 'auth' ? 1 : 0)
          for (const batch of calls) expect(batch.length).toBeLessThanOrEqual(REPLAY_BATCH_SIZE)

          // Removed entries are exactly the server-confirmed ones; drops are only rejected entries.
          expect([...removed].sort()).toEqual([...confirmedByServer].sort())
          for (const c of dropped) expect(invalid.has(c)).toBe(true)
          expect(result.confirmed).toBe(removed.length)
          expect(result.dropped).toBe(dropped.length)

          // Every other entry stays queued, in queue order.
          const gone = new Set([...removed, ...dropped])
          expect((await store.list(USER)).map((e) => e.clientId)).toEqual(
            myEntries.filter((e) => !gone.has(e.clientId)).map((e) => e.clientId),
          )
          expect(await store.list(OTHER)).toEqual(otherEntries)
        },
      ),
      RUNS,
    )
  }, 30_000)
})
