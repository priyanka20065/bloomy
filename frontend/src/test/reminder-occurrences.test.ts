/**
 * Phase 10 Reminder_Occurrences: example tests for `computeOccurrences`, one fixture group per
 * Reminder_Type plus key privacy, ordering, and input immutability.
 * `now` is built with local constructors, so every case is time-zone independent.
 *
 * **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 27.4**
 */
import type { Appointment } from '../lib/appointments'
import type { Habit, HabitLog } from '../lib/habits'
import type { Medicine } from '../lib/medicines'
import type { PlannerNote } from '../lib/planner'
import { computeOccurrences, type ReminderOccurrence, type SchedulerData } from '../lib/reminders/occurrences'
import { normalizePrefs } from '../lib/reminders/prefs'

/** Wednesday 2026-03-11 07:00 local time. */
const NOW = new Date(2026, 2, 11, 7, 0)
const TODAY = '2026-03-11'
const TOMORROW = '2026-03-12'
const MONDAY = '2026-03-09'

const ALL_ON = { appointments: true, medicines: true, planner: true, water: true, sleep: true, habits: true }
const prefs = (extra: Record<string, unknown> = {}) => normalizePrefs({ ...ALL_ON, ...extra })

const appt = (over: Partial<Appointment> = {}): Appointment => ({
  id: 'appt-1',
  date: TODAY,
  time: '10:00',
  doctor: 'Dr Secret Doctor',
  notes: 'secret appointment note',
  remindBefore: 30,
  ...over,
})

/** Medicine record ids are UUIDs (`expandSchedule` skips any other id). */
const MED_1 = '11111111-1111-4111-8111-111111111111'
const MED_2 = '22222222-2222-4222-8222-222222222222'
const MED_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const MED_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

const med = (over: Partial<Medicine> = {}): Medicine => ({
  id: MED_1,
  name: 'Secret Medicine Name',
  kind: 'medicine',
  scheduleMode: 'scheduled',
  times: ['08:00', '20:00'],
  note: 'secret medicine note',
  status: 'active',
  date: null,
  clientId: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
})

const note = (over: Partial<PlannerNote> = {}): PlannerNote => ({
  id: 'note-1',
  date: MONDAY,
  clientId: `planner-${MONDAY}`,
  focus: 'secret focus',
  blocks: [
    { date: TODAY, text: 'secret block today', done: false },
    { date: TOMORROW, text: 'secret block tomorrow', done: false },
  ],
  ...over,
})

const habit = (over: Partial<Habit> = {}): Habit => ({
  id: 'habit-1',
  name: 'Secret Habit Name',
  plant: 'tulip',
  why: 'secret reason',
  reminderTime: '19:00',
  date: '2026-01-01',
  ...over,
})

const log = (habitId: string, count: number, date = TODAY): HabitLog => ({ id: `log-${habitId}-${date}`, habitId, count, date })

const run = (data: SchedulerData, p = prefs()): ReminderOccurrence[] => computeOccurrences(data, p, NOW)
const slots = (out: ReminderOccurrence[]) => out.map((o) => `${o.type}@${o.day} ${o.time}`)

/** A fresh SchedulerData with every Reminder_Type producing at least one occurrence today. */
const fullData = (): SchedulerData => ({
  profile: {
    waterReminders: { enabled: true, everyMin: 60, from: '08:00', to: '10:00' },
    bedtimeReminder: { enabled: true, time: '22:30', minutesBefore: 30 },
  },
  appointments: [appt(), appt({ id: 'appt-2', date: TOMORROW, remindBefore: 1440 })],
  medicines: [med({ id: MED_B, times: ['08:00'] }), med({ id: MED_A, times: ['08:00'] })],
  plannerNote: note(),
  habits: [habit()],
  habitLogs: [],
})

describe('appointments', () => {
  it('treats an untimed appointment as starting at 09:00 on its Record_Date', () => {
    const out = run({ appointments: [appt({ time: undefined, remindBefore: 0 }), appt({ id: 'appt-2', time: undefined, remindBefore: 60 })] })
    expect(slots(out)).toEqual([`appointments@${TODAY} 08:00`, `appointments@${TODAY} 09:00`])
    expect(out[1]).toMatchObject({ key: `bloomly-reminder:appointments:appt-1:${TODAY}:09:00`, route: '/life/appointments' })
  })

  it('yields nothing for a done appointment or one with no remindBefore', () => {
    expect(run({ appointments: [appt({ done: true }), appt({ id: 'appt-2', remindBefore: undefined })] })).toEqual([])
  })

  it("reminds today for tomorrow's appointment with a 1-day remindBefore, but not a 30-minute one", () => {
    const out = run({
      appointments: [appt({ id: 'appt-2', date: TOMORROW, remindBefore: 1440 }), appt({ id: 'appt-3', date: TOMORROW })],
    })
    expect(out.map((o) => o.key)).toEqual([`bloomly-reminder:appointments:appt-2:${TODAY}:10:00`])
  })
})

describe('medicines', () => {
  it('yields each routine time of an active scheduled medicine due today', () => {
    const out = run({ medicines: [med({ weekdays: [3] })] })
    expect(slots(out)).toEqual([`medicines@${TODAY} 08:00`, `medicines@${TODAY} 20:00`])
    expect(out[0]).toMatchObject({ key: `bloomly-reminder:medicines:${MED_1}:${TODAY}:08:00`, route: '/health/medicines' })
  })

  it('yields nothing for an archived or an as-needed medicine', () => {
    expect(run({ medicines: [med({ status: 'archived' }), med({ id: MED_2, scheduleMode: 'as_needed', times: undefined })] })).toEqual([])
  })

  it('yields nothing for a medicine not scheduled on today’s weekday', () => {
    expect(run({ medicines: [med({ weekdays: [1, 5] })] })).toEqual([])
  })
})

describe('planner', () => {
  it('yields one occurrence at the Planner_Reminder_Time while today has an undone block', () => {
    expect(slots(run({ plannerNote: note() }))).toEqual([`planner@${TODAY} 08:00`])
    const out = run({ plannerNote: note() }, prefs({ plannerTime: '07:30' }))
    expect(out).toEqual([
      { type: 'planner', day: TODAY, time: '07:30', key: `bloomly-reminder:planner:planner:${TODAY}:07:30`, route: '/life/weekly-planner' },
    ])
  })

  it('yields nothing when today’s blocks are all done or the note is for another week', () => {
    const allDone = note({ blocks: [{ date: TODAY, text: 'secret', done: true }, { date: TOMORROW, text: 'secret', done: false }] })
    const lastWeek = note({ date: '2026-03-02', clientId: 'planner-2026-03-02' })
    expect(run({ plannerNote: allDone })).toEqual([])
    expect(run({ plannerNote: lastWeek })).toEqual([])
  })
})

describe('water', () => {
  it('yields from `from` every `everyMin` minutes up to and including `to`', () => {
    const out = run({ profile: { waterReminders: { enabled: true, everyMin: 60, from: '08:00', to: '10:00' } } })
    expect(out.map((o) => o.time)).toEqual(['08:00', '09:00', '10:00'])
    expect(out.every((o) => o.type === 'water' && o.day === TODAY && o.route === '/nutrition/hydration')).toBe(true)
  })

  it('yields nothing when `from` is not earlier than `to`, or when disabled', () => {
    expect(run({ profile: { waterReminders: { enabled: true, everyMin: 60, from: '10:00', to: '10:00' } } })).toEqual([])
    expect(run({ profile: { waterReminders: { enabled: true, everyMin: 60, from: '18:00', to: '08:00' } } })).toEqual([])
    expect(run({ profile: { waterReminders: { enabled: false, everyMin: 60, from: '08:00', to: '10:00' } } })).toEqual([])
  })
})

describe('bedtime', () => {
  it('yields one occurrence minutesBefore a bedtime before midnight', () => {
    const out = run({ profile: { bedtimeReminder: { enabled: true, time: '22:30', minutesBefore: 30 } } })
    expect(out).toEqual([{ type: 'bedtime', day: TODAY, time: '22:00', key: `bloomly-reminder:bedtime:bedtime:${TODAY}:22:00`, route: '/health/sleep' }])
  })

  it("yields today 23:45 for a 00:15 bedtime with a 30-minute offset (tomorrow's bedtime)", () => {
    const out = run({ profile: { bedtimeReminder: { enabled: true, time: '00:15', minutesBefore: 30 } } })
    expect(slots(out)).toEqual([`bedtime@${TODAY} 23:45`])
  })
})

describe('habits', () => {
  it('yields a due habit not yet done, and nothing for one already done today', () => {
    const out = run({
      habits: [habit(), habit({ id: 'habit-2', target: 2 }), habit({ id: 'habit-3' })],
      habitLogs: [log('habit-2', 1), log('habit-3', 1), log('habit-1', 5, '2026-03-10')],
    })
    expect(out.map((o) => o.key)).toEqual([
      `bloomly-reminder:habits:habit-1:${TODAY}:19:00`,
      `bloomly-reminder:habits:habit-2:${TODAY}:19:00`,
    ])
  })

  it('yields nothing for a habit not due today, archived, or without a reminderTime', () => {
    const out = run({
      habits: [habit({ days: [1, 5] }), habit({ id: 'habit-2', archived: true }), habit({ id: 'habit-3', reminderTime: undefined }), habit({ id: 'habit-4', date: TOMORROW })],
    })
    expect(out).toEqual([])
  })
})

describe('Type_Switch', () => {
  it('yields nothing for a Reminder_Type whose switch is off', () => {
    const types = (p: ReturnType<typeof prefs>) => [...new Set(run(fullData(), p).map((o) => o.type))].sort()
    expect(types(prefs())).toEqual(['appointments', 'bedtime', 'habits', 'medicines', 'planner', 'water'])
    expect(types(prefs({ water: false, sleep: false }))).toEqual(['appointments', 'habits', 'medicines', 'planner'])
    expect(types(prefs({ appointments: false, medicines: false, planner: false, habits: undefined }))).toEqual(['bedtime', 'water'])
    expect(run(fullData(), normalizePrefs({}))).toEqual([])
  })
})

describe('cross-cutting', () => {
  it('builds keys from type, record id or source name, day, and time only', () => {
    const out = run(fullData())
    expect(out.length).toBeGreaterThan(6)
    for (const o of out) {
      expect(o.key).toMatch(/^bloomly-reminder:(appointments|medicines|planner|water|bedtime|habits):[a-z0-9-]+:\d{4}-\d{2}-\d{2}:\d{2}:\d{2}$/)
      expect(o.key.toLowerCase()).not.toContain('secret')
      expect(o.key).toBe(`bloomly-reminder:${o.type}:${o.key.split(':')[2]}:${o.day}:${o.time}`)
    }
  })

  it('sorts by due time, then by key', () => {
    const out = run(fullData())
    expect(out.map((o) => o.key)).toEqual([
      `bloomly-reminder:medicines:${MED_A}:${TODAY}:08:00`,
      `bloomly-reminder:medicines:${MED_B}:${TODAY}:08:00`,
      `bloomly-reminder:planner:planner:${TODAY}:08:00`,
      `bloomly-reminder:water:water:${TODAY}:08:00`,
      `bloomly-reminder:water:water:${TODAY}:09:00`,
      `bloomly-reminder:appointments:appt-1:${TODAY}:09:30`,
      `bloomly-reminder:appointments:appt-2:${TODAY}:10:00`,
      `bloomly-reminder:water:water:${TODAY}:10:00`,
      `bloomly-reminder:habits:habit-1:${TODAY}:19:00`,
      `bloomly-reminder:bedtime:bedtime:${TODAY}:22:00`,
    ])
  })

  it('does not mutate its inputs', () => {
    const data = fullData()
    const p = prefs({ plannerTime: '07:30' })
    const before = JSON.stringify({ data, p, now: NOW.getTime() })
    run(data, p)
    expect(JSON.stringify({ data, p, now: NOW.getTime() })).toBe(before)
  })
})
