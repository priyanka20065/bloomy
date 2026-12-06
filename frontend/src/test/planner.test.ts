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
  type PlannerNoteData,
} from '../lib/planner'
import type { RecordView } from '../lib/records'
import type { Task } from '../lib/tasks'

const WEEK = '2026-03-02' // Monday
const DAYS = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08']

const task = (id: string, date: string | null): Task => ({ id, date, title: `Task ${id}` })
const appt = (id: string, date: string): Appointment => ({ id, date, doctor: `Dr ${id}` }) as Appointment
const habit = (id: string, extra: Partial<Habit> = {}): Habit => ({ id, date: '2026-01-01', name: `Habit ${id}`, plant: 'tulip', ...extra })
const note = (id: string, date: string | null, data: Record<string, unknown> = { title: id }): RecordView<unknown> => ({
  id,
  type: 'note',
  clientId: null,
  date,
  data,
  createdAt: '2026-03-01T00:00:00Z',
  updatedAt: '2026-03-01T00:00:00Z',
})

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) deepFreeze(v)
    Object.freeze(value)
  }
  return value
}

describe('weekStartMonday', () => {
  it('returns the same day for a Monday and the previous Monday for a Sunday', () => {
    expect(weekStartMonday('2026-03-02')).toBe('2026-03-02')
    expect(weekStartMonday('2026-03-04')).toBe('2026-03-02')
    expect(weekStartMonday('2026-03-08')).toBe('2026-03-02') // Sunday, US DST start
  })

  it('crosses year boundaries and DST transition dates without skipping a day', () => {
    expect(weekStartMonday('2026-01-01')).toBe('2025-12-29')
    expect(weekStartMonday('2026-03-29')).toBe('2026-03-23') // Sunday, EU DST start
    expect(weekStartMonday('2026-10-25')).toBe('2026-10-19') // Sunday, EU DST end
  })

  it('throws a RangeError for anything that is not a calendar date', () => {
    for (const bad of ['', '2026-02-30', '2026-3-2', 'not a date']) expect(() => weekStartMonday(bad)).toThrow(RangeError)
  })
})

describe('plannerWeekDays and plannerClientId', () => {
  it('lists seven consecutive ISO days, including across a year boundary', () => {
    expect(plannerWeekDays(WEEK)).toEqual(DAYS)
    expect(plannerWeekDays('2025-12-29')).toEqual(['2025-12-29', '2025-12-30', '2025-12-31', '2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04'])
    expect(plannerWeekDays('2026-10-19')[6]).toBe('2026-10-25')
  })

  it('derives one deterministic client id per week', () => {
    expect(plannerClientId(WEEK)).toBe('planner-2026-03-02')
  })
})

describe('buildPlannerNote', () => {
  it('trims fields, defaults done to false, omits an empty focus, and keeps unknown keys', () => {
    const r = buildPlannerNote(
      { focus: '  rest  ', blocks: [{ date: '2026-03-04', text: '  walk ', done: true }, { date: WEEK, text: 'yoga' } as never], extra: 1 },
      WEEK,
    )
    expect(r).toEqual({
      data: { extra: 1, focus: 'rest', blocks: [{ date: '2026-03-04', text: 'walk', done: true }, { date: WEEK, text: 'yoga', done: false }] },
    })
    const empty = buildPlannerNote({ focus: '   ' }, WEEK)
    expect(empty).toEqual({ data: { blocks: [] } })
    expect('data' in empty && 'focus' in empty.data).toBe(false)
  })

  it('requires the week to start on a Monday', () => {
    expect(buildPlannerNote({}, '2026-03-03')).toEqual({ error: 'The planner week must start on a Monday' })
    expect(buildPlannerNote({}, 'bad')).toEqual({ error: 'The planner week must start on a Monday' })
  })

  it('enforces the focus, block count, and block text bounds', () => {
    const okFocus = buildPlannerNote({ focus: 'f'.repeat(PLANNER_LIMITS.focus) }, WEEK)
    expect('data' in okFocus).toBe(true)
    expect(buildPlannerNote({ focus: 'f'.repeat(PLANNER_LIMITS.focus + 1) }, WEEK)).toHaveProperty('error')

    const block = { date: WEEK, text: 'x', done: false }
    expect('data' in buildPlannerNote({ blocks: Array(PLANNER_LIMITS.blocks).fill(block) }, WEEK)).toBe(true)
    expect(buildPlannerNote({ blocks: Array(PLANNER_LIMITS.blocks + 1).fill(block) }, WEEK)).toHaveProperty('error')

    expect('data' in buildPlannerNote({ blocks: [{ ...block, text: 't'.repeat(PLANNER_LIMITS.blockText) }] }, WEEK)).toBe(true)
    expect(buildPlannerNote({ blocks: [{ ...block, text: 't'.repeat(PLANNER_LIMITS.blockText + 1) }] }, WEEK)).toHaveProperty('error')
    expect(buildPlannerNote({ blocks: [{ ...block, text: '   ' }] }, WEEK)).toEqual({ error: 'Planner blocks need some text' })
  })

  it('rejects blocks dated outside the week', () => {
    const error = { error: 'Planner blocks must be dated within this week' }
    for (const date of ['2026-03-01', '2026-03-09', '2026-02-30', 'soon']) {
      expect(buildPlannerNote({ blocks: [{ date, text: 'plan', done: false }] }, WEEK)).toEqual(error)
    }
  })

  it('does not mutate a frozen input', () => {
    const input = deepFreeze({ focus: ' calm ', blocks: [{ date: '2026-03-05', text: ' read ', done: false }], extra: { a: 1 } })
    const r = buildPlannerNote(input, WEEK)
    expect(r).toEqual({ data: { extra: { a: 1 }, focus: 'calm', blocks: [{ date: '2026-03-05', text: 'read', done: false }] } })
    expect(input.blocks[0].text).toBe(' read ')
  })
})

describe('groupPlannerReferences', () => {
  const build = () => {
    const tasks = [task('t1', '2026-03-03'), task('t2', '2026-03-10'), task('t3', null)]
    const appointments = [appt('a1', '2026-03-08'), appt('a2', '2026-02-28')]
    const habits = [habit('h-daily'), habit('h-weekend', { days: [0, 6] }), habit('h-old', { archived: true })]
    const notes = [note('n1', '2026-03-05'), note('n2', '2026-03-05', { title: 'x', archived: true }), note('n3', null)]
    const plannerNote: PlannerNoteData = { blocks: [{ date: '2026-03-06', text: 'gym', done: true }, { date: '2026-03-20', text: 'late', done: false }] }
    return deepFreeze({ weekStart: WEEK, today: '2026-03-04', tasks, appointments, habits, habitLogs: [], notes, note: plannerNote })
  }

  it('returns seven day plans with today flagged', () => {
    const plans = groupPlannerReferences(build())
    expect(plans.map((p) => p.date)).toEqual(DAYS)
    expect(plans.filter((p) => p.isToday).map((p) => p.date)).toEqual(['2026-03-04'])
  })

  it('places each reference on its day and points at the original objects', () => {
    const input = build()
    const plans = groupPlannerReferences(input)
    const day = (d: string) => plans.find((p) => p.date === d)!

    expect(day('2026-03-03').tasks).toHaveLength(1)
    expect(day('2026-03-03').tasks[0]).toBe(input.tasks[0])
    expect(plans.flatMap((p) => p.tasks)).toHaveLength(1)

    expect(day('2026-03-08').appointments[0]).toBe(input.appointments[0])
    expect(plans.flatMap((p) => p.appointments)).toHaveLength(1)

    expect(day('2026-03-05').notes).toHaveLength(1)
    expect(day('2026-03-05').notes[0]).toBe(input.notes[0])
    expect(plans.flatMap((p) => p.notes)).toHaveLength(1)

    expect(day('2026-03-06').blocks).toEqual([{ date: '2026-03-06', text: 'gym', done: true }])
    expect(plans.flatMap((p) => p.blocks)).toHaveLength(1)
  })

  it('places non-archived habits on their due weekdays (0 = Sunday)', () => {
    const input = build()
    const plans = groupPlannerReferences(input)
    for (const p of plans) {
      const ids = p.habits.map((h) => h.id)
      const weekend = p.date === '2026-03-07' || p.date === '2026-03-08'
      expect(ids).toEqual(weekend ? ['h-daily', 'h-weekend'] : ['h-daily'])
      expect(p.habits[0]).toBe(input.habits[0])
    }
  })

  it('leaves frozen inputs untouched and copies nothing into the planner note', () => {
    const input = build()
    const before = JSON.stringify(input)
    expect(() => groupPlannerReferences(input)).not.toThrow()
    expect(JSON.stringify(input)).toBe(before)
    expect(Object.keys(input.note!)).toEqual(['blocks'])
  })
})
