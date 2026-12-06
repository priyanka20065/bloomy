// Feature: phase-10-polish-release, Property 8: The offline queue holds only allow-listed, valid, user-scoped entries within the cap
/**
 * For any sequence of create attempts across users and types, `enqueue` stores an entry only for an
 * allow-listed type with builder-valid data and a valid clientId, scoped to its user, never past 200
 * per user, and the results match an independent model.
 *
 * **Validates: Requirements 12.1, 12.2, 12.4, 12.5, 12.6, 12.7, 12.8, 12.10, 15.6**
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { MemoryQueueStore } from '../lib/offline/volatileStore'
import {
  ALLOWED_OFFLINE_TYPES,
  enqueue,
  validateOfflineData,
  type EnqueueResult,
  type QueuedEntry,
} from '../lib/offline/queue'

const RUNS = { numRuns: 120 }
const CAP = 200
const ALLOWED = ['water', 'meal', 'mood_log', 'activity_log'] as const
const EXCLUDED = [
  'medicine', 'medicine_log', 'medical_history', 'vault_item', 'lab_result',
  'health_note', 'appointment', 'voice_entry', 'planner_note',
] as const

/* ---------- Labelled payload generators (validity known independently of the queue code) ---------- */

interface Attempt {
  user: number
  type: string
  clientId: string
  clientIdValid: boolean
  date: string | null
  data: unknown
  dataValid: boolean
}
type Payload = { date: string | null; data: unknown; valid: boolean }

const pad = (n: number) => String(n).padStart(2, '0')
const validDate = fc
  .record({ y: fc.integer({ min: 2020, max: 2030 }), m: fc.integer({ min: 1, max: 12 }), d: fc.integer({ min: 1, max: 28 }) })
  .map(({ y, m, d }) => `${y}-${pad(m)}-${pad(d)}`)
const badDate = fc.constantFrom('2024-02-30', '2024-13-01', '2023-02-29', 'yesterday', '', '2024/01/05')
const shortText = fc.string({ minLength: 1, maxLength: 20 }).filter((s) => s.trim().length > 0)

const good = (date: fc.Arbitrary<string | null>, data: fc.Arbitrary<unknown>): fc.Arbitrary<Payload> =>
  fc.record({ date, data }).map((p) => ({ ...p, valid: true }))
const bad = (date: fc.Arbitrary<string | null>, data: fc.Arbitrary<unknown>): fc.Arbitrary<Payload> =>
  fc.record({ date, data }).map((p) => ({ ...p, valid: false }))

const waterData = fc.integer({ min: 1, max: 5000 }).map((ml) => ({ ml }))
const water = fc.oneof(
  good(fc.oneof(validDate, fc.constant(null)), waterData),
  bad(badDate, waterData),
  bad(validDate, fc.constantFrom({ ml: 0 }, { ml: 5001 }, { ml: '250' }, { ml: Number.NaN }, {}, 'water', null, [250])),
)

const mealData = fc.record(
  {
    mealType: fc.constantFrom('breakfast', 'lunch', 'dinner', 'snack'),
    name: shortText,
    kcal: fc.integer({ min: 0, max: 3000 }),
    items: fc.constant([]),
    notes: fc.string({ maxLength: 30 }),
  },
  { requiredKeys: ['mealType', 'name', 'kcal'] },
)
const meal = fc.oneof(
  good(validDate, mealData),
  bad(fc.oneof(badDate, fc.constant(null)), mealData),
  bad(
    validDate,
    fc.tuple(mealData, fc.constantFrom<Record<string, unknown>>(
      { mealType: 'brunch' }, { mealType: undefined }, { name: '   ' }, { name: 'x'.repeat(121) },
      { kcal: -1 }, { kcal: undefined }, { kcal: '400' }, { items: 'soup' },
    )).map(([d, defect]) => ({ ...d, ...defect })),
  ),
)

const moodData = fc.record(
  {
    mood: fc.constantFrom('happy', 'excited', 'calm', 'okay', 'sad', 'anxious', 'stressed', 'irritated', 'tired'),
    intensity: fc.integer({ min: 1, max: 5 }),
    tags: fc.array(fc.constantFrom('grateful', 'hopeful', 'calm-day'), { maxLength: 3 }),
    note: fc.string({ maxLength: 40 }),
  },
  { requiredKeys: ['mood'] },
)
const mood = fc.oneof(
  good(validDate, moodData),
  bad(fc.oneof(badDate, fc.constant(null)), moodData),
  bad(
    validDate,
    fc.tuple(moodData, fc.constantFrom<Record<string, unknown>>(
      { mood: 'meh' }, { mood: undefined }, { tags: 'grateful' }, { note: 'n'.repeat(2001) },
    )).map(([d, defect]) => ({ ...d, ...defect })),
  ),
)

const activityData = fc.record(
  {
    category: fc.constantFrom('walking', 'yoga', 'stretching', 'beginner', 'home', 'relaxation', 'other'),
    name: shortText.filter((s) => s.trim().length <= 120),
    durationMin: fc.integer({ min: 1, max: 600 }),
    intensity: fc.constantFrom('light', 'moderate', 'vigorous'),
    kcal: fc.integer({ min: 0, max: 3000 }),
    distanceKm: fc.integer({ min: 0, max: 200 }),
  },
  { requiredKeys: ['category', 'name', 'durationMin'] },
)
const activity = fc.oneof(
  good(validDate, activityData),
  bad(fc.oneof(badDate, fc.constant(null)), activityData),
  bad(
    validDate,
    fc.tuple(activityData, fc.constantFrom<Record<string, unknown>>(
      { category: 'swimming' }, { name: '' }, { name: '  ' }, { durationMin: 0 }, { durationMin: 601 },
      { durationMin: 1.5 }, { durationMin: '30' }, { intensity: 'extreme' }, { kcal: 3001 }, { kcal: -1 },
      { kcal: 2.5 }, { distanceKm: 201 },
    )).map(([d, defect]) => ({ ...d, ...defect })),
  ),
)

const PAYLOADS: Record<(typeof ALLOWED)[number], fc.Arbitrary<Payload>> = { water, meal, mood_log: mood, activity_log: activity }
const anyPayload = fc.oneof(water, meal, mood, activity)

const clientIdArb = fc.oneof(
  { weight: 6, arbitrary: fc.string({ minLength: 1, maxLength: 96 }).map((id) => ({ id, valid: true })) },
  { weight: 1, arbitrary: fc.constant({ id: '', valid: false }) },
  { weight: 1, arbitrary: fc.integer({ min: 97, max: 140 }).map((n) => ({ id: 'c'.repeat(n), valid: false })) },
)

const otherType = fc.string({ maxLength: 16 }).filter((s) => !(ALLOWED as readonly string[]).includes(s))

const attemptArb = (users: number): fc.Arbitrary<Attempt> =>
  fc
    .record({
      user: fc.integer({ min: 0, max: users - 1 }),
      clientId: clientIdArb,
      typed: fc.oneof(
        { weight: 6, arbitrary: fc.constantFrom(...ALLOWED).chain((type) => PAYLOADS[type].map((p) => ({ type: type as string, p }))) },
        { weight: 2, arbitrary: fc.tuple(fc.constantFrom<string>(...EXCLUDED), anyPayload).map(([type, p]) => ({ type, p })) },
        { weight: 1, arbitrary: fc.tuple(otherType, anyPayload).map(([type, p]) => ({ type, p })) },
      ),
    })
    .map(({ user, clientId, typed }) => ({
      user,
      type: typed.type,
      clientId: clientId.id,
      clientIdValid: clientId.valid,
      date: typed.p.date,
      data: typed.p.data,
      dataValid: typed.p.valid,
    }))

const scenarioArb = fc.integer({ min: 2, max: 3 }).chain((users) =>
  fc.record({
    users: fc.constant(users),
    // Seed user 0 close to (or at) the cap in some runs to exercise rejected-full cheaply.
    seed: fc.oneof(fc.constant(0), fc.integer({ min: 195, max: CAP })),
    attempts: fc.array(attemptArb(users), { maxLength: 30 }),
  }),
)

const seedEntries = (userId: string, n: number): QueuedEntry[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `seed-${i}`,
    userId,
    type: 'water',
    clientId: `seed-client-${i}`,
    date: '2024-05-01',
    data: { ml: 250 },
    queuedAt: '2024-05-01T08:00:00.000Z',
  }))

/* ---------- Property ---------- */

describe('Property 8: offline queue invariants', () => {
  it('stores only allow-listed, valid, user-scoped entries within the cap, matching the model', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ users, seed, attempts }) => {
        const userIds = Array.from({ length: users }, (_, i) => `user-${i}`)
        const seeded = seedEntries(userIds[0], seed)
        const store = new MemoryQueueStore(seeded)

        // Independent model: per-user list of expected entries (seed first, then queued in attempt order).
        type Expected = { type: string; clientId: string; date: string | null; input: unknown; seededEntry?: QueuedEntry }
        const model = new Map<string, Expected[]>(userIds.map((u) => [u, []]))
        for (const e of seeded) model.get(e.userId)!.push({ type: e.type, clientId: e.clientId, date: e.date, input: e.data, seededEntry: e })

        for (const a of attempts) {
          const userId = userIds[a.user]
          const expected: EnqueueResult = !(ALLOWED as readonly string[]).includes(a.type)
            ? 'rejected-type'
            : !a.clientIdValid || !a.dataValid
              ? 'rejected-invalid'
              : model.get(userId)!.length >= CAP
                ? 'rejected-full'
                : 'queued'
          const actual = await enqueue(store, userId, a.type, a.clientId, a.date, a.data)
          expect(actual).toBe(expected)
          if (expected === 'queued') model.get(userId)!.push({ type: a.type, clientId: a.clientId, date: a.date, input: a.data })
        }

        for (const userId of userIds) {
          const list = await store.list(userId)
          const want = model.get(userId)!
          expect(await store.count(userId)).toBe(want.length)
          expect(list.length).toBeLessThanOrEqual(CAP)
          // Scoped to the user, in attempt order, clientIds preserved exactly.
          expect(list.map((e) => e.clientId)).toEqual(want.map((w) => w.clientId))
          list.forEach((entry, i) => {
            const w = want[i]
            expect(entry.userId).toBe(userId)
            expect(entry.type).toBe(w.type)
            expect((ALLOWED_OFFLINE_TYPES as readonly string[]).includes(entry.type)).toBe(true)
            expect(entry.date).toBe(w.date)
            expect(validateOfflineData(entry.type, entry.date, entry.data)).not.toBeNull()
            // Earlier (seeded) entries are untouched; non-mood data is stored as passed (mood is cleaned).
            if (w.seededEntry) expect(entry).toEqual(w.seededEntry)
            else if (entry.type !== 'mood_log') expect(entry.data).toEqual(w.input)
          })
        }
      }),
      RUNS,
    )
  }, 30_000)
})
