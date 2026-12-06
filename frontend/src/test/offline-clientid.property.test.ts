// Feature: phase-10-polish-release, Property 9: A queued entry keeps its original clientId across every replay
/**
 * For any queued entries and any sequence of Sync_API failures and retries, every item a replay sends
 * carries the clientId stored at enqueue together with that entry's original type, date, and data. No
 * clientId is ever regenerated or altered, a resend never changes the data, and each confirmed entry is
 * removed exactly once, so the Sync_API's clientId idempotency collapses repeats into no duplicate record.
 *
 * **Validates: Requirements 12.3, 14.7, 14.13**
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../lib/api'
import { MemoryQueueStore } from '../lib/offline/volatileStore'
import { validateOfflineData, type AllowedOfflineType, type QueuedEntry } from '../lib/offline/queue'
import { replay, REPLAY_BATCH_SIZE, type ReplaySync } from '../lib/offline/replay'
import type { SyncItem } from '../lib/records'

const RUNS = { numRuns: 120 }
const USER = 'user-a'
const MAX_ATTEMPTS = 6

/* ---------- Valid payloads for the four allowed types ---------- */

type Payload = { type: AllowedOfflineType; date: string | null; data: Record<string, unknown> }

const pad = (n: number) => String(n).padStart(2, '0')
const validDate = fc
  .record({ y: fc.integer({ min: 2020, max: 2030 }), m: fc.integer({ min: 1, max: 12 }), d: fc.integer({ min: 1, max: 28 }) })
  .map(({ y, m, d }) => `${y}-${pad(m)}-${pad(d)}`)
const shortText = fc.string({ minLength: 1, maxLength: 20 }).filter((s) => s.trim().length > 0)

const water = fc.record({
  type: fc.constant<AllowedOfflineType>('water'),
  date: fc.oneof(validDate, fc.constant(null)),
  data: fc.integer({ min: 1, max: 5000 }).map((ml) => ({ ml })),
})
const meal = fc.record({
  type: fc.constant<AllowedOfflineType>('meal'),
  date: validDate,
  data: fc.record(
    {
      mealType: fc.constantFrom('breakfast', 'lunch', 'dinner', 'snack'),
      name: shortText,
      kcal: fc.integer({ min: 0, max: 3000 }),
      items: fc.constant([]),
      notes: fc.string({ maxLength: 30 }),
    },
    { requiredKeys: ['mealType', 'name', 'kcal'] },
  ),
})
const mood = fc.record({
  type: fc.constant<AllowedOfflineType>('mood_log'),
  date: validDate,
  data: fc.record(
    {
      mood: fc.constantFrom('happy', 'excited', 'calm', 'okay', 'sad', 'anxious', 'stressed', 'irritated', 'tired'),
      intensity: fc.integer({ min: 1, max: 5 }),
      tags: fc.array(fc.constantFrom('grateful', 'hopeful', 'calm-day'), { maxLength: 3 }),
      note: fc.string({ maxLength: 40 }),
    },
    { requiredKeys: ['mood'] },
  ),
})
const activity = fc.record({
  type: fc.constant<AllowedOfflineType>('activity_log'),
  date: validDate,
  data: fc.record(
    {
      category: fc.constantFrom('walking', 'yoga', 'stretching', 'beginner', 'home', 'relaxation', 'other'),
      name: shortText,
      durationMin: fc.integer({ min: 1, max: 600 }),
      intensity: fc.constantFrom('light', 'moderate', 'vigorous'),
      kcal: fc.integer({ min: 0, max: 3000 }),
      distanceKm: fc.integer({ min: 0, max: 200 }),
    },
    { requiredKeys: ['category', 'name', 'durationMin'] },
  ),
})
const payloadArb: fc.Arbitrary<Payload> = fc.oneof(water, meal, mood, activity)

/* ---------- Sync_API outcomes, one drawn per request ---------- */

type Outcome =
  | { kind: 'type-error' }
  | { kind: 'api-error'; status: 0 | 429 | 500 | 503 | 401 }
  | { kind: 'confirm-all' }
  | { kind: 'confirm-subset'; mask: boolean[] }
  | { kind: 'reject-bad' }

const outcomeArb: fc.Arbitrary<Outcome> = fc.oneof(
  fc.constant<Outcome>({ kind: 'type-error' }),
  fc.constantFrom(0, 429, 500, 503, 401).map((status) => ({ kind: 'api-error', status }) as Outcome),
  fc.constant<Outcome>({ kind: 'confirm-all' }),
  fc
    .array(fc.boolean(), { minLength: REPLAY_BATCH_SIZE, maxLength: REPLAY_BATCH_SIZE })
    .map((mask) => ({ kind: 'confirm-subset', mask }) as Outcome),
  fc.constant<Outcome>({ kind: 'reject-bad' }),
)

const scenarioArb = fc.integer({ min: 1, max: 60 }).chain((n) =>
  fc.record({
    payloads: fc.array(payloadArb, { minLength: n, maxLength: n }),
    clientIds: fc.uniqueArray(fc.string({ minLength: 1, maxLength: 96 }), { minLength: n, maxLength: n }),
    badIndex: fc.option(fc.integer({ min: 0, max: n - 1 }), { nil: undefined }),
    outcomes: fc.array(outcomeArb, { minLength: 1, maxLength: 40 }),
    attempts: fc.integer({ min: 1, max: MAX_ATTEMPTS }),
  }),
)

/** The SyncItem a replay must send for an entry: original type, clientId, data, and date when stored. */
const itemOf = (e: QueuedEntry): SyncItem =>
  e.date === null
    ? { type: e.type, clientId: e.clientId, data: e.data }
    : { type: e.type, clientId: e.clientId, data: e.data, date: e.date }

describe('Property 9: a queued entry keeps its original clientId across every replay', () => {
  it('sends only stored clientIds with their original fields and removes each confirmed entry once', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ payloads, clientIds, badIndex, outcomes, attempts }) => {
        const seed: QueuedEntry[] = payloads.map((p, i) => {
          const data = validateOfflineData(p.type, p.date, p.data)
          expect(data).not.toBeNull()
          return {
            id: `e${i}`,
            userId: USER,
            type: p.type,
            clientId: clientIds[i],
            date: p.date,
            data: data as Record<string, unknown>,
            queuedAt: '2025-03-14T08:00:00.000Z',
          }
        })
        const original = new Map(seed.map((e) => [e.clientId, structuredClone(e)]))
        const badClientId = badIndex === undefined ? undefined : seed[badIndex].clientId
        const store = new MemoryQueueStore(seed)

        const sentItems: SyncItem[] = []
        const serverConfirmed = new Set<string>()
        let call = 0
        const sync: ReplaySync = async (items) => {
          sentItems.push(...structuredClone(items))
          const outcome = outcomes[call++ % outcomes.length]
          const confirm = (list: SyncItem[]) => {
            for (const i of list) serverConfirmed.add(i.clientId)
            return { records: list.map((i) => ({ clientId: i.clientId })) }
          }
          switch (outcome.kind) {
            case 'type-error':
              throw new TypeError('Failed to fetch')
            case 'api-error':
              throw new ApiError(outcome.status, 'Sync failed')
            case 'confirm-all':
              return confirm(items)
            case 'confirm-subset':
              return confirm(items.filter((_, i) => outcome.mask[i % outcome.mask.length]))
            case 'reject-bad':
              if (badClientId !== undefined && items.some((i) => i.clientId === badClientId)) {
                throw new ApiError(400, 'Bad request')
              }
              return confirm(items)
          }
        }

        const removed: string[] = []
        const dropped: string[] = []
        const gone = new Set<string>()
        for (let attempt = 0; attempt < attempts; attempt++) {
          if ((await store.count(USER)) === 0) break
          const sentBefore = sentItems.length
          await replay(store, USER, sync, {
            onRemoved: (e) => removed.push(e.clientId),
            onDropped: (e) => dropped.push(e.clientId),
          })
          // An entry removed by an earlier attempt is never sent again.
          for (const item of sentItems.slice(sentBefore)) expect(gone.has(item.clientId)).toBe(false)
          for (const id of [...removed, ...dropped]) gone.add(id)
        }

        // Every sent item is exactly the stored entry's original item: same clientId, type, date, and data.
        for (const item of sentItems) {
          const stored = original.get(item.clientId)
          expect(stored).toBeDefined()
          expect(item).toEqual(itemOf(stored as QueuedEntry))
        }

        // Each entry leaves the queue at most once, and only the designated bad entry is ever dropped.
        expect(new Set(removed).size).toBe(removed.length)
        expect(new Set(dropped).size).toBe(dropped.length)
        expect(removed.filter((id) => dropped.includes(id))).toEqual([])
        for (const id of dropped) expect(id).toBe(badClientId)

        // Exactly the entries the server confirmed are removed as confirmed.
        expect(new Set(removed)).toEqual(serverConfirmed)

        // What remains is the untouched original entries, in queue order.
        expect(await store.list(USER)).toEqual(seed.filter((e) => !gone.has(e.clientId)))
      }),
      RUNS,
    )
  }, 30_000)
})
