// Feature: phase-10-polish-release, Property 6: Notification text is fixed copy with no user content
/**
 * For any occurrence built by `computeOccurrences` from Scheduler_Data full of arbitrary
 * User_Entered_Content, and any `hidePreviews` value, `buildNotification` uses only the fixed
 * Reminder_Copy (or the Private_Notice), carries only the type and Target_Route in `data`, uses
 * the App_Icon, tags with the Reminder_Key, and leaks no user text.
 *
 * **Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 9.4**
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Appointment } from '../lib/appointments'
import type { Habit } from '../lib/habits'
import type { Medicine } from '../lib/medicines'
import type { PlannerNote } from '../lib/planner'
import { PRIVATE_NOTICE, REMINDER_COPY, REMINDER_TYPES, TARGET_ROUTE } from '../lib/reminders/copy'
import { APP_ICON, buildNotification } from '../lib/reminders/notify'
import { computeOccurrences, type SchedulerData } from '../lib/reminders/occurrences'
import { normalizePrefs } from '../lib/reminders/prefs'

const NUM_RUNS = 100

/** Wednesday 2026-03-11 07:00 local time; Monday of its week is 2026-03-09. */
const NOW = new Date(2026, 2, 11, 7, 0)
const TODAY = '2026-03-11'
const MONDAY = '2026-03-09'
const PREFS = normalizePrefs({ appointments: true, medicines: true, planner: true, water: true, sleep: true, habits: true })

/** Every fixed string a notification view may legitimately contain. */
const FIXED_STRINGS = [
  ...Object.values(REMINDER_COPY).flatMap((c) => [c.title, c.body]),
  PRIVATE_NOTICE,
  ...Object.values(TARGET_ROUTE),
  ...REMINDER_TYPES,
  APP_ICON,
  'title',
  'body',
  'tag',
  'icon',
  'data',
  'type',
  'route',
]

const ROUTES = new Set(Object.values(TARGET_ROUTE))
const FORBIDDEN = /\b(dose|dosage|take \d|mg\b|diagnos|prescri|treat(ment)?|cure|symptom)\b/i
const ENGLISH = /^[\x20-\x7E\u2018\u2019\u201C\u201D\u2013\u2014\u2026]+$/

/** Arbitrary user text wrapped around a unique sentinel. */
const text = (sentinel: string) =>
  fc
    .tuple(fc.oneof(fc.string({ maxLength: 12 }), fc.fullUnicodeString({ maxLength: 12 })), fc.string({ maxLength: 12 }))
    .map(([a, b]) => `${a}${sentinel}${b}`)

const hhmm = fc.tuple(fc.integer({ min: 8, max: 21 }), fc.integer({ min: 0, max: 59 })).map(
  ([h, m]) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` as `${number}:${number}`,
)

/** Medicine record ids must be UUIDs. */
const uuid = (i: number) => {
  const d = String(i + 1)
  return `${d.repeat(8)}-${d.repeat(4)}-4${d.repeat(3)}-8${d.repeat(3)}-${d.repeat(12)}`
}

const appointmentArb = (i: number): fc.Arbitrary<Appointment> =>
  fc
    .record({
      doctor: text(`ZQXAPDOC${i}QXZ`),
      place: text(`ZQXAPPLC${i}QXZ`),
      reason: text(`ZQXAPRSN${i}QXZ`),
      notes: text(`ZQXAPNTS${i}QXZ`),
      question: text(`ZQXAPQST${i}QXZ`),
      time: hhmm,
      remindBefore: fc.integer({ min: 0, max: 60 }),
    })
    .map(({ question, ...a }) => ({ id: `appt-${i}`, date: TODAY, questions: [question], ...a }))

const medicineArb = (i: number): fc.Arbitrary<Medicine> =>
  fc.record({ name: text(`ZQXMDNAM${i}QXZ`), note: text(`ZQXMDNOT${i}QXZ`), time: hhmm }).map(({ name, note, time }) => ({
    id: uuid(i),
    name,
    kind: 'medicine',
    scheduleMode: 'scheduled',
    times: [time],
    note,
    status: 'active',
    date: null,
    clientId: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  }))

const habitArb = (i: number): fc.Arbitrary<Habit> =>
  fc.record({ name: text(`ZQXHBNAM${i}QXZ`), why: text(`ZQXHBWHY${i}QXZ`), reminderTime: hhmm }).map((h) => ({
    id: `habit-${i}`,
    plant: 'tulip',
    date: '2026-01-01',
    ...h,
  }))

const plannerArb: fc.Arbitrary<PlannerNote> = fc
  .record({ focus: text('ZQXPLFOCQXZ'), today: text('ZQXPLBK0QXZ'), later: text('ZQXPLBK1QXZ') })
  .map(({ focus, today, later }) => ({
    id: 'note-1',
    date: MONDAY,
    clientId: `planner-${MONDAY}`,
    focus,
    blocks: [
      { date: TODAY, text: today, done: false },
      { date: '2026-03-12', text: later, done: false },
    ],
  }))

const listOf = <T>(make: (i: number) => fc.Arbitrary<T>) =>
  fc.integer({ min: 1, max: 3 }).chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => make(i))))

const dataArb: fc.Arbitrary<SchedulerData> = fc
  .record({
    appointments: listOf(appointmentArb),
    medicines: listOf(medicineArb),
    habits: listOf(habitArb),
    plannerNote: plannerArb,
  })
  .map((d) => ({
    ...d,
    habitLogs: [],
    profile: {
      waterReminders: { enabled: true, everyMin: 120, from: '08:00', to: '12:00' },
      bedtimeReminder: { enabled: true, time: '22:30', minutesBefore: 30 },
    },
  }))

/** Every user-entered string in the data, plus each sentinel. */
function userStrings(d: SchedulerData): { sentinels: string[]; values: string[] } {
  const values = [
    ...(d.appointments ?? []).flatMap((a) => [a.doctor, a.place, a.reason, a.notes, ...(a.questions ?? [])]),
    ...(d.medicines ?? []).flatMap((m) => [m.name, m.note]),
    ...(d.habits ?? []).flatMap((h) => [h.name, h.why]),
    d.plannerNote?.focus,
    ...(d.plannerNote?.blocks ?? []).map((b) => b.text),
  ].filter((v): v is string => typeof v === 'string')
  const sentinels = values.map((v) => /ZQX[A-Z]+\d*QXZ/.exec(v)?.[0]).filter((s): s is string => !!s)
  return { sentinels, values }
}

describe('Property 6: notification text is fixed copy with no user content', () => {
  it('builds views from fixed copy only, with type/route data, the app icon, and the key as tag', () => {
    fc.assert(
      fc.property(dataArb, fc.boolean(), (data, hidePreviews) => {
        const occurrences = computeOccurrences(data, PREFS, NOW)
        // Every Reminder_Type produced at least one occurrence, so all copy paths are exercised.
        expect(new Set(occurrences.map((o) => o.type))).toEqual(new Set(REMINDER_TYPES))

        const { sentinels, values } = userStrings(data)
        expect(sentinels.length).toBe(values.length)
        const fixed = [...FIXED_STRINGS, ...occurrences.map((o) => o.key)]
        const checked = values.filter((v) => v.length >= 3 && !fixed.some((f) => f.includes(v)))

        for (const o of occurrences) {
          const view = buildNotification(o, hidePreviews)
          const copy = REMINDER_COPY[o.type]
          expect(view.title).toBe(hidePreviews ? PRIVATE_NOTICE : copy.title)
          expect(view.body).toBe(hidePreviews ? PRIVATE_NOTICE : copy.body)
          expect(view.icon).toBe(APP_ICON)
          expect(view.icon).toBe('/icons/icon-192.png')
          expect(view.tag).toBe(o.key)
          expect(Object.keys(view.data).sort()).toEqual(['route', 'type'])
          expect(view.data.type).toBe(o.type)
          expect(ROUTES.has(view.data.route)).toBe(true)
          expect(view.data.route).toBe(TARGET_ROUTE[o.type])

          const json = JSON.stringify(view)
          for (const s of sentinels) expect(json.includes(s)).toBe(false)
          for (const v of checked) {
            expect(json.includes(v)).toBe(false)
            expect(json.includes(JSON.stringify(v).slice(1, -1))).toBe(false)
          }
        }
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('uses English copy with no dose, diagnosis, prescription, or treatment wording', () => {
    const strings = [...Object.values(REMINDER_COPY).flatMap((c) => [c.title, c.body]), PRIVATE_NOTICE]
    expect(strings).toHaveLength(REMINDER_TYPES.length * 2 + 1)
    for (const s of strings) {
      expect(s).toMatch(ENGLISH)
      expect(s).not.toMatch(FORBIDDEN)
    }
  })
})
