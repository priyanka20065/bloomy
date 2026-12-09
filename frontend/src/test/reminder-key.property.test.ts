// Feature: phase-10-polish-release, Property 7: Reminder keys are deterministic, unique, and content-free
// **Validates: Requirements 6.7**
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Appointment } from '../lib/appointments'
import { toISO } from '../lib/dates'
import type { Habit, HabitLog } from '../lib/habits'
import type { HHMM, ISODate, Medicine } from '../lib/medicines'
import { weekStartMonday, type PlannerNote } from '../lib/planner'
import { REMINDER_TYPES, reminderKey, type ReminderType } from '../lib/reminders/copy'
import { computeOccurrences, type SchedulerData } from '../lib/reminders/occurrences'
import { normalizePrefs } from '../lib/reminders/prefs'

const RUNS = { numRuns: 200 }
const ALL_ON = { appointments: true, medicines: true, planner: true, water: true, sleep: true, habits: true }
const FIXED_SOURCES: Partial<Record<ReminderType, string>> = { water: 'water', bedtime: 'bedtime', planner: 'planner' }
const KEY_PREFIX = 'bloomly-reminder'

const pad = (n: number): string => String(n).padStart(2, '0')
const timeArb = fc.tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 })).map(([h, m]) => `${pad(h)}:${pad(m)}`)
/** Arbitrary text placed before and after a unique sentinel. */
const textArb = fc.tuple(fc.string({ maxLength: 12 }), fc.string({ maxLength: 12 }))
type RawText = [string, string]
const idArb = fc.stringMatching(/^[a-z0-9-]{1,16}$/)

const apptArb = fc.record({
  dayOffset: fc.integer({ min: -1, max: 8 }),
  time: fc.option(timeArb, { nil: undefined }),
  remindBefore: fc.option(fc.constantFrom(0, 15, 30, 60, 120, 1440, 2880, 10080), { nil: undefined }),
  done: fc.boolean(),
  doctor: textArb,
  place: textArb,
  reason: textArb,
  title: textArb,
  notes: textArb,
})

const medArb = fc.record({
  times: fc.array(timeArb, { maxLength: 4 }),
  weekdays: fc.option(fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 7 }), { nil: undefined }),
  startOffset: fc.option(fc.integer({ min: -30, max: 2 }), { nil: null }),
  active: fc.boolean(),
  scheduled: fc.boolean(),
  name: textArb,
  note: textArb,
  reason: textArb,
  clinician: textArb,
})

const habitArb = fc.record({
  reminderTime: fc.option(timeArb, { nil: undefined }),
  days: fc.option(fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 7 }), { nil: undefined }),
  startOffset: fc.option(fc.integer({ min: -30, max: 2 }), { nil: null }),
  target: fc.integer({ min: 1, max: 3 }),
  archived: fc.boolean(),
  loggedToday: fc.integer({ min: 0, max: 3 }),
  name: textArb,
  why: textArb,
})

const blockArb = fc.record({ dayOffset: fc.integer({ min: -3, max: 3 }), done: fc.boolean(), text: textArb })

const rawArb = fc.record({
  dayOffset: fc.integer({ min: 0, max: 730 }),
  hour: fc.integer({ min: 0, max: 23 }),
  minute: fc.integer({ min: 0, max: 59 }),
  plannerTime: fc.option(timeArb, { nil: undefined }),
  water: fc.record({ from: timeArb, to: timeArb, everyMin: fc.constantFrom(30, 45, 60, 90, 120) }),
  bedtime: fc.record({ time: timeArb, minutesBefore: fc.integer({ min: 0, max: 180 }) }),
  appts: fc.uniqueArray(fc.tuple(idArb, apptArb), { maxLength: 5, selector: ([id]) => id }),
  meds: fc.uniqueArray(fc.tuple(fc.uuid(), medArb), { maxLength: 4, selector: ([id]) => id }),
  habits: fc.uniqueArray(fc.tuple(idArb, habitArb), { maxLength: 4, selector: ([id]) => id }),
  planner: fc.option(fc.record({ focus: textArb, blocks: fc.array(blockArb, { maxLength: 6 }) }), { nil: null }),
  shuffleSeed: fc.integer(),
})
type Raw = typeof rawArb extends fc.Arbitrary<infer T> ? T : never

interface Built {
  now: Date
  data: SchedulerData
  plannerTime: string | undefined
  /** Allowed source ids per Reminder_Type. */
  sources: Record<ReminderType, Set<string>>
  /** Every structural string a key may legitimately contain. */
  corpus: string[]
  sentinels: string[]
  values: string[]
  fragments: string[]
}

/** Builds Scheduler_Data whose every user-text field holds a unique `USERTEXT_<n>` sentinel. */
function build(raw: Raw): Built {
  const now = new Date(2026, 0, 1 + raw.dayOffset, raw.hour, raw.minute)
  const day = (n: number): string => toISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n))
  const today = day(0)
  const sentinels: string[] = []
  const values: string[] = []
  const fragments: string[] = []
  const text = ([a, b]: RawText): string => {
    const s = `USERTEXT_${sentinels.length}`
    const v = `${a}${s}${b}`
    sentinels.push(s)
    values.push(v)
    fragments.push(a, b)
    return v
  }

  const appointments: Appointment[] = raw.appts.map(([id, a]) => ({
    id,
    date: day(a.dayOffset),
    time: a.time,
    remindBefore: a.remindBefore,
    done: a.done,
    doctor: text(a.doctor),
    place: text(a.place),
    reason: text(a.reason),
    title: text(a.title),
    notes: text(a.notes),
  }))
  const medicines: Medicine[] = raw.meds.map(([id, m]) => ({
    id,
    name: text(m.name),
    kind: 'medicine',
    scheduleMode: m.scheduled ? 'scheduled' : 'as_needed',
    times: m.times as HHMM[],
    weekdays: m.weekdays,
    note: text(m.note),
    reason: text(m.reason),
    prescribingClinician: text(m.clinician),
    status: m.active ? 'active' : 'archived',
    date: m.startOffset === null ? null : (day(m.startOffset) as ISODate),
    clientId: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  }))
  const habits: Habit[] = raw.habits.map(([id, h]) => ({
    id,
    name: text(h.name),
    why: text(h.why),
    plant: 'tulip',
    reminderTime: h.reminderTime,
    days: h.days,
    target: h.target,
    archived: h.archived,
    date: h.startOffset === null ? null : day(h.startOffset),
  }))
  const habitLogs: HabitLog[] = raw.habits
    .filter(([, h]) => h.loggedToday > 0)
    .map(([id, h]) => ({ id: `log-${id}`, habitId: id, count: h.loggedToday, date: today }))
  const monday = weekStartMonday(today)
  const plannerNote: PlannerNote | null = raw.planner && {
    id: 'note-1',
    date: monday,
    clientId: `planner-${monday}`,
    focus: text(raw.planner.focus),
    blocks: raw.planner.blocks.map((b) => ({ date: day(b.dayOffset), done: b.done, text: text(b.text) })),
  }

  const data: SchedulerData = {
    profile: {
      waterReminders: { enabled: true, ...raw.water },
      bedtimeReminder: { enabled: true, ...raw.bedtime },
    },
    appointments,
    medicines,
    plannerNote,
    habits,
    habitLogs,
  }
  const sources: Record<ReminderType, Set<string>> = {
    appointments: new Set(appointments.map((a) => a.id)),
    medicines: new Set(medicines.map((m) => m.id)),
    habits: new Set(habits.map((h) => h.id)),
    water: new Set(['water']),
    bedtime: new Set(['bedtime']),
    planner: new Set(['planner']),
  }
  const corpus = [
    KEY_PREFIX,
    ...REMINDER_TYPES,
    ...Object.values(sources).flatMap((s) => [...s]),
    ...[-2, -1, 0, 1, 2].map(day),
  ]
  return { now, data, plannerTime: raw.plannerTime, sources, corpus, sentinels, values, fragments }
}

/** Deterministic permutation of `list` driven by `seed`. */
function shuffled<T>(list: readonly T[] | undefined, seed: number): T[] {
  const rank = (i: number): number => {
    let x = (seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0
    return (x ^ (x >>> 13)) >>> 0
  }
  return (list ?? []).map((v, i) => ({ v, r: rank(i) })).sort((a, b) => a.r - b.r).map(({ v }) => v)
}

const sortedKeys = (data: SchedulerData, b: Built): string[] =>
  computeOccurrences(data, normalizePrefs({ ...ALL_ON, plannerTime: b.plannerTime }), b.now)
    .map((o) => o.key)
    .sort()

describe('Property 7: Reminder keys are deterministic, unique, and content-free', () => {
  it('computeOccurrences keys are unique, stable under recompute and record order, and hold no user text', () => {
    fc.assert(
      fc.property(rawArb, (raw) => {
        const b = build(raw)
        const prefs = normalizePrefs({ ...ALL_ON, plannerTime: b.plannerTime })
        const out = computeOccurrences(b.data, prefs, b.now)
        const keys = out.map((o) => o.key)

        // Unique within one result.
        expect(new Set(keys).size).toBe(keys.length)

        // Same key set when recomputed and when the record arrays are cloned and shuffled.
        const again = sortedKeys(b.data, b)
        const reordered: SchedulerData = structuredClone({
          ...b.data,
          appointments: shuffled(b.data.appointments, raw.shuffleSeed),
          medicines: shuffled(b.data.medicines, raw.shuffleSeed + 1),
          habits: shuffled(b.data.habits, raw.shuffleSeed + 2),
          habitLogs: shuffled(b.data.habitLogs, raw.shuffleSeed + 3),
          plannerNote: b.data.plannerNote && { ...b.data.plannerNote, blocks: shuffled(b.data.plannerNote.blocks, raw.shuffleSeed + 4) },
        })
        expect(again).toEqual([...keys].sort())
        expect(sortedKeys(reordered, b)).toEqual(again)

        for (const o of out) {
          // Built only from type, a record id or fixed source name, day, and time.
          const sourceId = o.key.split(':')[2]
          expect(b.sources[o.type].has(sourceId)).toBe(true)
          if (FIXED_SOURCES[o.type]) expect(sourceId).toBe(FIXED_SOURCES[o.type])
          expect(o.day).toMatch(/^\d{4}-\d{2}-\d{2}$/)
          expect(o.time).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/)
          expect(o.key).toBe(reminderKey(o.type, sourceId, o.day, o.time))

          // Content-free: no sentinel, no full user-text value, no non-structural text fragment.
          for (const s of b.sentinels) expect(o.key).not.toContain(s)
          for (const v of b.values) expect(o.key.includes(v)).toBe(false)
          const structural = [...b.corpus, o.time]
          for (const f of b.fragments) {
            if (f.length < 3 || f.includes(':') || structural.some((c) => c.includes(f))) continue
            expect(o.key.includes(f)).toBe(false)
          }
        }
      }),
      RUNS,
    )
    // 200 generated schedules take about 5 s on a busy machine, past Vitest's default test timeout.
  }, 20_000)

  it('reminderKey is deterministic and injective over distinct tuples', () => {
    const tupleArb = fc.tuple(
      fc.constantFrom(...REMINDER_TYPES),
      fc.string({ maxLength: 20 }).filter((s) => !s.includes(':')),
      fc.date({ min: new Date(2000, 0, 1), max: new Date(2099, 11, 31), noInvalidDate: true }).map(toISO),
      timeArb,
    )
    fc.assert(
      fc.property(fc.uniqueArray(tupleArb, { minLength: 1, maxLength: 20, selector: (t) => JSON.stringify(t) }), (tuples) => {
        const keys = tuples.map(([type, id, day, time]) => reminderKey(type, id, day, time))
        expect(tuples.map(([type, id, day, time]) => reminderKey(type, id, day, time))).toEqual(keys)
        expect(new Set(keys).size).toBe(tuples.length)
      }),
      { numRuns: 300 },
    )
  })
})
