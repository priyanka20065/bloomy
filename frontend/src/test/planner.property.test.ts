// Feature: phase-9-assistant-planner, Property 8: Planner week arithmetic is Monday-anchored and DST-safe
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Appointment } from '../lib/appointments'
import type { Habit } from '../lib/habits'
import {
  buildPlannerNote,
  groupPlannerReferences,
  PLANNER_LIMITS,
  plannerClientId,
  plannerWeekDays,
  weekStartMonday,
  type PlannerBlock,
  type PlannerNoteData,
} from '../lib/planner'
import type { RecordView } from '../lib/records'
import type { Task } from '../lib/tasks'

const RUNS = { numRuns: 150 }
const DAY_MS = 86_400_000

/* ---------- Independent UTC-only oracle ---------- */

const isoFromUtc = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
const utcOf = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}
const shift = (iso: string, days: number): string => isoFromUtc(utcOf(iso) + days * DAY_MS)
const utcWeekday = (iso: string): number => new Date(utcOf(iso)).getUTCDay() // 0 = Sunday
const oracleMonday = (iso: string): string => shift(iso, -((utcWeekday(iso) + 6) % 7))

const MIN_DAY = Date.UTC(1970, 0, 1) / DAY_MS
const MAX_DAY = Date.UTC(2100, 11, 31) / DAY_MS

/** DST transitions (US, EU, AU, historical Brazil midnight switch) plus their neighbours, leap days and range edges. */
const DST_ANCHORS = [
  '2024-03-10', '2024-11-03', '2024-03-31', '2024-10-27', '2025-03-09', '2025-11-02', '2025-03-30', '2025-10-26',
  '2026-03-08', '2026-11-01', '2026-03-29', '2026-10-25', '2026-04-05', '2026-10-04', '2018-11-04', '2019-02-17',
  '1970-01-01', '2000-02-29', '2024-02-29', '2100-02-28', '2100-03-01', '2100-12-31', '1999-12-31', '2000-01-01',
]
const DST_ADJACENT = DST_ANCHORS.flatMap((d) => [shift(d, -1), d, shift(d, 1)])

const isoDateArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: MIN_DAY, max: MAX_DAY }).map((n) => isoFromUtc(n * DAY_MS)) },
  { weight: 1, arbitrary: fc.constantFrom(...DST_ADJACENT) },
)
const mondayArb = isoDateArb.map(oracleMonday)

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) deepFreeze(v)
    Object.freeze(value)
  }
  return value
}

describe('Property 8: planner week arithmetic', () => {
  it('weekStartMonday returns the Monday on or before the date, within six days', () => {
    fc.assert(
      fc.property(isoDateArb, (date) => {
        const start = weekStartMonday(date)
        expect(start).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        expect(new Date(utcOf(start)).getUTCDay()).toBe(1)
        const diff = (utcOf(date) - utcOf(start)) / DAY_MS
        expect(Number.isInteger(diff)).toBe(true)
        expect(diff).toBeGreaterThanOrEqual(0)
        expect(diff).toBeLessThanOrEqual(6)
        expect(start).toBe(oracleMonday(date))
        expect(weekStartMonday(start)).toBe(start)
      }),
      RUNS,
    )
  })

  it('plannerWeekDays lists seven consecutive distinct days that all map back to the same Monday', () => {
    fc.assert(
      fc.property(isoDateArb, (date) => {
        const start = weekStartMonday(date)
        const days = plannerWeekDays(start)
        expect(days).toHaveLength(7)
        expect(new Set(days).size).toBe(7)
        expect(days[0]).toBe(start)
        expect(days).toContain(date)
        days.forEach((d, i) => {
          expect(isoFromUtc(utcOf(d))).toBe(d) // a real calendar date
          expect(utcOf(d) - utcOf(start)).toBe(i * DAY_MS) // no skipped or repeated day across DST
          expect(weekStartMonday(d)).toBe(start)
        })
        expect(plannerClientId(start)).toBe(`planner-${start}`)
        expect(plannerClientId(start).length).toBeLessThanOrEqual(96)
      }),
      RUNS,
    )
  })
})

/* ---------- Property 9 ---------- */

const pad = fc.constantFrom('', ' ', '  ', '\t', ' \n ')
const coreTextArb = (max: number) => fc.string({ minLength: 1, maxLength: max }).filter((s) => s.trim().length > 0)
const paddedArb = (core: fc.Arbitrary<string>) => fc.tuple(pad, core, pad).map(([a, c, b]) => `${a}${c}${b}`)

interface Draft {
  focus?: string
  blocks: { date: string; text: string; done?: boolean }[]
  extra?: { tag: string }
}

const validBlockArb = (weekStart: string) =>
  fc.record(
    { date: fc.integer({ min: 0, max: 6 }).map((i) => shift(weekStart, i)), text: paddedArb(coreTextArb(PLANNER_LIMITS.blockText)), done: fc.boolean() },
    { requiredKeys: ['date', 'text'] },
  )

const validDraftArb = mondayArb.chain((weekStart) =>
  fc.tuple(
    fc.constant(weekStart),
    fc.record(
      {
        focus: fc.oneof(paddedArb(coreTextArb(PLANNER_LIMITS.focus)), pad),
        blocks: fc.array(validBlockArb(weekStart), { maxLength: PLANNER_LIMITS.blocks }),
        extra: fc.record({ tag: fc.string({ maxLength: 8 }) }),
      },
      { requiredKeys: ['blocks'] },
    ) as fc.Arbitrary<Draft>,
  ),
)

/** Unconstrained-ish drafts: block dates up to a week either side, text that may be blank or too long, too many blocks. */
const anyDraftArb = mondayArb.chain((weekStart) =>
  fc.tuple(
    fc.constant(weekStart),
    fc.record(
      {
        focus: fc.oneof(fc.string({ maxLength: 20 }), fc.string({ minLength: PLANNER_LIMITS.focus - 2, maxLength: PLANNER_LIMITS.focus + 4 })),
        blocks: fc.array(
          fc.record(
            {
              date: fc.integer({ min: -7, max: 13 }).map((i) => shift(weekStart, i)),
              text: fc.oneof(fc.string({ maxLength: 20 }), fc.string({ minLength: PLANNER_LIMITS.blockText - 2, maxLength: PLANNER_LIMITS.blockText + 4 })),
              done: fc.boolean(),
            },
            { requiredKeys: ['date', 'text'] },
          ),
          { maxLength: PLANNER_LIMITS.blocks + 3 },
        ),
      },
      { requiredKeys: ['blocks'] },
    ) as fc.Arbitrary<Draft>,
  ),
)

const outOfWeekOffsetArb = fc.oneof(fc.integer({ min: -400, max: -1 }), fc.integer({ min: 7, max: 400 }))

// Feature: phase-9-assistant-planner, Property 9: Planner note builder keeps blocks inside the week
describe('Property 9: planner note builder', () => {
  it('accepts every valid draft with trimmed text, defaulted done, and kept extras, without mutating it', () => {
    fc.assert(
      fc.property(validDraftArb, ([weekStart, raw]) => {
        const before = JSON.stringify(raw)
        const draft = deepFreeze(raw)
        const r = buildPlannerNote(draft as Partial<PlannerNoteData>, weekStart)
        expect(JSON.stringify(draft)).toBe(before)
        if (!('data' in r)) throw new Error(`rejected a valid draft: ${r.error}`)
        const focus = draft.focus?.trim()
        expect(r.data.focus).toBe(focus ? focus : undefined)
        expect('focus' in r.data).toBe(!!focus)
        expect(r.data.extra).toEqual(draft.extra)
        expect(r.data.blocks).toEqual(draft.blocks.map((b) => ({ date: b.date, text: b.text.trim(), done: b.done === true })))
      }),
      RUNS,
    )
  })

  it('either errors or returns data inside the week and within limits; out-of-week drafts are always rejected', () => {
    fc.assert(
      fc.property(anyDraftArb, ([weekStart, raw]) => {
        const before = JSON.stringify(raw)
        const draft = deepFreeze(raw)
        const r = buildPlannerNote(draft as Partial<PlannerNoteData>, weekStart)
        expect(JSON.stringify(draft)).toBe(before)
        const week = new Set(plannerWeekDays(weekStart))
        if ('error' in r) {
          expect(typeof r.error).toBe('string')
          expect(r.error.length).toBeGreaterThan(0)
        } else {
          if (r.data.focus !== undefined) {
            expect(r.data.focus).toBe(r.data.focus.trim())
            expect(r.data.focus.length).toBeGreaterThan(0)
            expect(r.data.focus.length).toBeLessThanOrEqual(PLANNER_LIMITS.focus)
          }
          expect(r.data.blocks.length).toBeLessThanOrEqual(PLANNER_LIMITS.blocks)
          for (const b of r.data.blocks) {
            expect(week.has(b.date)).toBe(true)
            expect(b.text).toBe(b.text.trim())
            expect(b.text.length).toBeGreaterThanOrEqual(1)
            expect(b.text.length).toBeLessThanOrEqual(PLANNER_LIMITS.blockText)
            expect(typeof b.done).toBe('boolean')
          }
        }
        if (draft.blocks.some((b) => !week.has(b.date))) expect(r).toHaveProperty('error')
      }),
      RUNS,
    )
  })

  it('rejects an otherwise valid draft with one out-of-week block, naming the blocks', () => {
    fc.assert(
      fc.property(validDraftArb, outOfWeekOffsetArb, fc.nat(), ([weekStart, raw], offset, at) => {
        const blocks = [...raw.blocks]
        if (blocks.length >= PLANNER_LIMITS.blocks) blocks.pop()
        blocks.splice(at % (blocks.length + 1), 0, { date: shift(weekStart, offset), text: 'plan', done: false })
        const draft = deepFreeze({ ...raw, blocks })
        const before = JSON.stringify(draft)
        expect(buildPlannerNote(draft as Partial<PlannerNoteData>, weekStart)).toEqual({ error: 'Planner blocks must be dated within this week' })
        expect(JSON.stringify(draft)).toBe(before)
      }),
      RUNS,
    )
  })
})

/* ---------- Property 10 ---------- */

const offsetDate = (weekStart: string) =>
  fc.oneof(fc.integer({ min: -10, max: 16 }).map((i) => shift(weekStart, i)), fc.constant(null))

const referencesArb = mondayArb.chain((weekStart) =>
  fc.record({
    weekStart: fc.constant(weekStart),
    today: fc.integer({ min: -3, max: 9 }).map((i) => shift(weekStart, i)),
    tasks: fc
      .array(offsetDate(weekStart), { maxLength: 12 })
      .map((ds) => ds.map((date, i): Task => ({ id: `t${i}`, date, title: `Task ${i}` }))),
    appointments: fc
      .array(fc.integer({ min: -10, max: 16 }), { maxLength: 8 })
      .map((ns) => ns.map((n, i) => ({ id: `a${i}`, date: shift(weekStart, n), doctor: `Dr ${i}` }) as Appointment)),
    habits: fc
      .array(
        fc.record(
          {
            date: fc.oneof(fc.integer({ min: -20, max: 10 }).map((i) => shift(weekStart, i)), fc.constant(null)),
            days: fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { maxLength: 7 }),
            archived: fc.boolean(),
          },
          { requiredKeys: ['date'] },
        ),
        { maxLength: 6 },
      )
      .map((hs) => hs.map((h, i): Habit => ({ id: `h${i}`, name: `Habit ${i}`, plant: 'tulip', ...h }))),
    notes: fc
      .array(fc.tuple(offsetDate(weekStart), fc.boolean()), { maxLength: 8 })
      .map((ns) =>
        ns.map(([date, archived], i): RecordView<unknown> => ({
          id: `n${i}`,
          type: 'note',
          clientId: null,
          date,
          data: archived ? { title: `Note ${i}`, archived: true } : { title: `Note ${i}` },
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        })),
      ),
    note: fc.option(
      fc
        .array(fc.tuple(fc.integer({ min: -10, max: 16 }), coreTextArb(20), fc.boolean()), { maxLength: 8 })
        .map((bs): PlannerNoteData => ({ focus: 'week', blocks: bs.map(([n, text, done]): PlannerBlock => ({ date: shift(weekStart, n), text, done })) })),
      { nil: null },
    ),
    habitLogs: fc.constant([]),
  }),
)

/** Independent due-day oracle: on or after the start day, and on a listed weekday (0 = Sunday) if days are set. */
const oracleDue = (h: Habit, date: string): boolean =>
  (!h.date || date >= h.date) && (!h.days || h.days.length === 0 || h.days.includes(utcWeekday(date)))

// Feature: phase-9-assistant-planner, Property 10: Planner reference grouping is complete and copy-free
describe('Property 10: planner reference grouping', () => {
  it('places every in-week reference exactly once on its day, by identity, and leaves inputs unchanged', () => {
    fc.assert(
      fc.property(referencesArb, (raw) => {
        const before = JSON.stringify(raw)
        const input = deepFreeze(raw)
        const plans = groupPlannerReferences(input)
        const week = plannerWeekDays(input.weekStart)

        expect(plans.map((p) => p.date)).toEqual(week)
        for (const p of plans) expect(p.isToday).toBe(p.date === input.today)

        const check = <T extends { date: string | null }>(refs: readonly T[], pick: (p: (typeof plans)[number]) => readonly T[], include: (r: T) => boolean) => {
          for (const ref of refs) {
            const hits = plans.flatMap((p) => pick(p).filter((x) => x === ref).map(() => p.date))
            expect(hits).toEqual(ref.date && week.includes(ref.date) && include(ref) ? [ref.date] : [])
          }
          const expectedTotal = refs.filter((r) => r.date && week.includes(r.date) && include(r)).length
          expect(plans.reduce((n, p) => n + pick(p).length, 0)).toBe(expectedTotal)
        }
        check(input.tasks, (p) => p.tasks, () => true)
        check(input.appointments, (p) => p.appointments, () => true)
        check(input.notes, (p) => p.notes, (n) => !(n.data as { archived?: boolean }).archived)

        for (const p of plans) {
          const expected = input.habits.filter((h) => !h.archived && oracleDue(h, p.date))
          expect(p.habits).toHaveLength(expected.length)
          p.habits.forEach((h, i) => expect(h).toBe(expected[i]))
        }

        const noteBlocks = input.note?.blocks ?? []
        for (const p of plans) expect(p.blocks).toEqual(noteBlocks.filter((b) => b.date === p.date))

        // Nothing is written back into the planner note or any other input.
        expect(JSON.stringify(input)).toBe(before)
        if (input.note) expect(Object.keys(input.note).sort()).toEqual(['blocks', 'focus'])
      }),
      RUNS,
    )
  })
})
