// Feature: phase-10-polish-release, Property 3: Occurrence computation is pure, type-gated, and source-correct
// **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 7.4**
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Appointment } from '../lib/appointments'
import type { Habit, HabitLog } from '../lib/habits'
import type { HHMM as MedTime, ISODate, Medicine } from '../lib/medicines'
import type { PlannerNote } from '../lib/planner'
import { TARGET_ROUTE, type ReminderType } from '../lib/reminders/copy'
import { computeOccurrences, TYPE_SWITCH, type ReminderOccurrence, type SchedulerData } from '../lib/reminders/occurrences'
import { normalizePrefs, type NotificationPrefs } from '../lib/reminders/prefs'

const RUNS = { numRuns: 150 }

// Independent oracle data and helpers (not imported from src/lib).
const TYPES: readonly ReminderType[] = ['appointments', 'medicines', 'planner', 'water', 'bedtime', 'habits']
const SWITCH_OF: Record<ReminderType, keyof NotificationPrefs> = {
  appointments: 'appointments',
  medicines: 'medicines',
  planner: 'planner',
  water: 'water',
  bedtime: 'sleep',
  habits: 'habits',
}
const VALID_TIME = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/
const pad = (n: number) => String(n).padStart(2, '0')
const fmt = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const partsOf = (day: string) => day.split('-').map(Number) as [number, number, number]
/** Local_Day `n` calendar days after `day`. */
const addDays = (day: string, n: number) => {
  const [y, m, d] = partsOf(day)
  return isoOf(new Date(y, m - 1, d + n))
}
/** Local wall-clock `offsetMin` minutes after `time` on `day`. */
const shiftLocal = (day: string, time: string, offsetMin: number) => {
  const [y, m, d] = partsOf(day)
  const at = new Date(y, m - 1, d, Number(time.slice(0, 2)), Number(time.slice(3, 5)) + offsetMin)
  return { day: isoOf(at), time: `${pad(at.getHours())}:${pad(at.getMinutes())}` }
}
const dueAt = (o: ReminderOccurrence) => {
  const [y, m, d] = partsOf(o.day)
  return new Date(y, m - 1, d, Number(o.time.slice(0, 2)), Number(o.time.slice(3, 5))).getTime()
}

// ---- Generators ----
const hhmm = fc.tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 })).map(([h, m]) => `${pad(h)}:${pad(m)}`)
const opt = <T>(a: fc.Arbitrary<T>) => fc.option(a, { nil: undefined })

const nowArb = fc.record({
  y: fc.integer({ min: 2020, max: 2032 }),
  mo: fc.integer({ min: 0, max: 11 }),
  d: fc.integer({ min: 1, max: 31 }),
  h: fc.integer({ min: 0, max: 23 }),
  mi: fc.integer({ min: 0, max: 59 }),
})

const apptArb = fc.record({
  off: fc.integer({ min: -1, max: 8 }),
  time: fc.oneof(hhmm, fc.constant(undefined), fc.constant('25:99')),
  remindBefore: fc.oneof(fc.constantFrom(0, 15, 30, 60, 120, 1440, 2880, 10080), fc.constant(undefined)),
  done: opt(fc.boolean()),
})

const medArb = fc.record({
  id: fc.uuid(),
  times: fc.uniqueArray(hhmm, { maxLength: 3 }),
  weekdays: opt(fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 7 })),
  status: fc.constantFrom('active' as const, 'archived' as const),
  scheduleMode: fc.constantFrom('scheduled' as const, 'as_needed' as const),
  startOff: opt(fc.integer({ min: -5, max: 2 })),
  endOff: opt(fc.integer({ min: -2, max: 5 })),
})

const plannerArb = opt(
  fc.record({
    weekShift: fc.oneof(fc.constant(0), fc.integer({ min: -3, max: 3 })),
    blocks: fc.array(fc.record({ dayIdx: fc.integer({ min: 0, max: 6 }), done: fc.boolean() }), { maxLength: 4 }),
  }),
)

const habitArb = fc.record({
  days: opt(fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 7 })),
  target: opt(fc.integer({ min: 1, max: 3 })),
  reminderTime: opt(hhmm),
  archived: opt(fc.boolean()),
  startOff: fc.integer({ min: -5, max: 2 }),
})
const habitLogArb = fc.record({
  habitIdx: fc.integer({ min: 0, max: 2 }),
  count: fc.integer({ min: 0, max: 3 }),
  dayOff: fc.constantFrom(0, -1),
})

const rawArb = fc.record({
  water: opt(fc.record({ enabled: fc.boolean(), everyMin: fc.integer({ min: 30, max: 240 }), from: hhmm, to: hhmm })),
  bedtime: opt(fc.record({ enabled: fc.boolean(), time: hhmm, minutesBefore: fc.integer({ min: 0, max: 120 }) })),
  appts: fc.array(apptArb, { maxLength: 4 }),
  meds: fc.uniqueArray(medArb, { maxLength: 3, selector: (m) => m.id }),
  planner: plannerArb,
  habits: fc.array(habitArb, { maxLength: 3 }),
  logs: fc.array(habitLogArb, { maxLength: 4 }),
})

const prefsArb = fc
  .record({
    appointments: fc.boolean(),
    medicines: fc.boolean(),
    planner: fc.boolean(),
    water: fc.boolean(),
    sleep: fc.boolean(),
    habits: fc.boolean(),
    meals: fc.boolean(),
    plannerTime: fc.oneof(hhmm, fc.constant('7am'), fc.constant(undefined)),
  })
  .map((raw) => normalizePrefs(raw))

type Raw = typeof rawArb extends fc.Arbitrary<infer T> ? T : never

/** Builds Scheduler_Data around `today` (fixtures follow `reminder-occurrences.test.ts`). */
function build(raw: Raw, today: string, monday: string): SchedulerData {
  const data: SchedulerData = {}
  if (raw.water || raw.bedtime) {
    data.profile = {}
    if (raw.water) data.profile.waterReminders = raw.water
    if (raw.bedtime) data.profile.bedtimeReminder = raw.bedtime
  }
  data.appointments = raw.appts.map(
    (a, i): Appointment => ({
      id: `appt-${i}`,
      date: addDays(today, a.off),
      time: a.time,
      doctor: 'Dr Secret Doctor',
      remindBefore: a.remindBefore,
      done: a.done,
    }),
  )
  data.medicines = raw.meds.map(
    (m): Medicine => ({
      id: m.id,
      name: 'Secret Medicine Name',
      kind: 'medicine',
      scheduleMode: m.scheduleMode,
      times: m.scheduleMode === 'scheduled' ? (m.times as MedTime[]) : undefined,
      weekdays: m.weekdays,
      endDate: m.endOff === undefined ? undefined : (addDays(today, m.endOff) as ISODate),
      status: m.status,
      date: m.startOff === undefined ? null : (addDays(today, m.startOff) as ISODate),
      clientId: null,
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z',
    }),
  )
  if (raw.planner) {
    const week = addDays(monday, raw.planner.weekShift * 7)
    data.plannerNote = {
      id: 'note-1',
      date: week,
      clientId: `planner-${week}`,
      focus: 'secret focus',
      blocks: raw.planner.blocks.map((b) => ({ date: addDays(week, b.dayIdx), text: 'secret block', done: b.done })),
    } satisfies PlannerNote
  }
  data.habits = raw.habits.map(
    (h, i): Habit => ({
      id: `habit-${i}`,
      name: 'Secret Habit Name',
      plant: 'tulip',
      days: h.days,
      target: h.target,
      reminderTime: h.reminderTime,
      archived: h.archived,
      date: addDays(today, h.startOff),
    }),
  )
  data.habitLogs = raw.logs.map(
    (l, i): HabitLog => ({ id: `log-${i}`, habitId: `habit-${l.habitIdx}`, count: l.count, date: addDays(today, l.dayOff) }),
  )
  return data
}

describe('Property 3: Occurrence computation is pure, type-gated, and source-correct', () => {
  it('holds for generated Scheduler_Data, prefs, and clock times', () => {
    expect(TYPE_SWITCH).toEqual(SWITCH_OF)
    fc.assert(
      fc.property(nowArb, rawArb, prefsArb, (n, raw, prefs) => {
        const now = new Date(n.y, n.mo, n.d, n.h, n.mi)
        // Skip invalid calendar days and DST-nonexistent local times.
        fc.pre(now.getFullYear() === n.y && now.getMonth() === n.mo && now.getDate() === n.d)
        fc.pre(now.getHours() === n.h && now.getMinutes() === n.mi)
        const today = isoOf(now)
        const monday = addDays(today, -((now.getDay() + 6) % 7))
        const data = build(raw, today, monday)
        const on = (t: ReminderType) => prefs[SWITCH_OF[t]] === true

        // (a) purity
        const before = JSON.stringify({ data, prefs, now: now.getTime() })
        const out = computeOccurrences(data, prefs, now)
        expect(computeOccurrences(data, prefs, now)).toEqual(out)
        expect(JSON.stringify({ data, prefs, now: now.getTime() })).toBe(before)

        // (b) type gate
        for (const o of out) expect(on(o.type)).toBe(true)
        for (const t of TYPES) {
          if (!on(t)) continue
          const off = { ...prefs, [SWITCH_OF[t]]: false } as NotificationPrefs
          expect(computeOccurrences(data, off, now)).toEqual(out.filter((o) => o.type !== t))
        }

        // (c) today + valid time; (e) keys, routes, order
        const keys = new Set<string>()
        for (const o of out) {
          expect(o.day).toBe(today)
          expect(o.time).toMatch(VALID_TIME)
          expect(o.route).toBe(TARGET_ROUTE[o.type])
          keys.add(o.key)
        }
        expect(keys.size).toBe(out.length)
        for (let i = 1; i < out.length; i++) {
          const a = out[i - 1]
          const b = out[i]
          expect(dueAt(a) < dueAt(b) || (dueAt(a) === dueAt(b) && a.key < b.key)).toBe(true)
        }

        const ofType = (t: ReminderType) => out.filter((o) => o.type === t)

        // (d) water
        const w = raw.water
        const waterExpected: string[] = []
        if (w && w.enabled && on('water') && toMin(w.from) < toMin(w.to)) {
          for (let m = toMin(w.from); m <= toMin(w.to); m += w.everyMin) waterExpected.push(fmt(m))
        }
        expect(ofType('water').map((o) => o.time).sort()).toEqual(waterExpected.sort())

        // (d) bedtime
        const bed = ofType('bedtime')
        const b = raw.bedtime
        if (b && b.enabled && on('bedtime')) {
          expect(bed).toHaveLength(1)
          const expMin = (toMin(b.time) - b.minutesBefore + 1440) % 1440
          const [y, m, d] = partsOf(today)
          const probe = new Date(y, m - 1, d, 0, expMin)
          // Compare only when that wall-clock time exists today (no DST gap).
          if (isoOf(probe) === today && probe.getHours() * 60 + probe.getMinutes() === expMin) {
            expect(bed[0].time).toBe(fmt(expMin))
          }
        } else {
          expect(bed).toEqual([])
        }

        // (d) planner
        const planner = ofType('planner')
        const p = raw.planner
        const plannerDue =
          on('planner') &&
          !!p &&
          p.weekShift === 0 &&
          p.blocks.some((blk) => addDays(monday, blk.dayIdx) === today && blk.done === false)
        expect(planner).toHaveLength(plannerDue ? 1 : 0)
        if (plannerDue) expect(planner[0].time).toBe(prefs.plannerTime)

        // (d) appointments: emitted ones are not done and due today; and every due one is emitted
        const appts = data.appointments ?? []
        for (const o of ofType('appointments')) {
          const a = appts.find((x) => o.key === `bloomly-reminder:appointments:${x.id}:${o.day}:${o.time}`)
          expect(a).toBeDefined()
          expect(a!.done).not.toBe(true)
          const start = typeof a!.time === 'string' && VALID_TIME.test(a!.time) ? a!.time : '09:00'
          expect(shiftLocal(a!.date, start, -(a!.remindBefore as number))).toEqual({ day: today, time: o.time })
        }
        const apptExpected = on('appointments')
          ? appts
              .filter((a) => a.done !== true && typeof a.remindBefore === 'number')
              .map((a) => ({ a, due: shiftLocal(a.date, typeof a.time === 'string' && VALID_TIME.test(a.time) ? a.time : '09:00', -(a.remindBefore as number)) }))
              .filter(({ due }) => due.day === today)
              .map(({ a, due }) => `${a.id}@${due.time}`)
              .sort()
          : []
        expect(ofType('appointments').map((o) => `${o.key.split(':')[2]}@${o.time}`).sort()).toEqual(apptExpected)
      }),
      RUNS,
    )
  }, 20000)
})
