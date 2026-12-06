import fc from 'fast-check'
import { addDays, parseISO, toISO } from '../lib/dates'
import {
  buildHabit,
  completionRate,
  growthStage,
  isDoneOn,
  isDueOn,
  isThirsty,
  scheduleLabel,
  startDay,
  streak,
  todaySummary,
  totalDone,
  type Habit,
  type HabitLog,
} from '../lib/habits'

const TODAY = '2025-06-15' // a Sunday
const day = (offset: number) => toISO(addDays(parseISO(TODAY), offset))
const habit = (over: Partial<Habit> = {}): Habit => ({ id: 'h1', name: 'Water', plant: 'daisy', date: day(-100), ...over })
const log = (date: string, count = 1, habitId = 'h1'): HabitLog => ({ id: `l-${habitId}-${date}`, habitId, date, count })
const logs = (...offsets: number[]) => offsets.map((o) => log(day(o)))

describe('buildHabit', () => {
  it('trims and builds the minimal habit', () => {
    expect(buildHabit({ name: '  Read  ', plant: 'rose' })).toEqual({ data: { name: 'Read', plant: 'rose' } })
  })
  it('validates name and plant', () => {
    expect(buildHabit({ name: '   ', plant: 'rose' })).toEqual({ error: 'Give your habit a name' })
    expect(buildHabit({ name: 'x'.repeat(61), plant: 'rose' })).toEqual({ error: 'Habit names can be at most 60 characters' })
    expect(buildHabit({ name: 'x', plant: 'oak' as never })).toEqual({ error: 'Pick a plant for your habit' })
  })
  it('cleans days', () => {
    expect(buildHabit({ name: 'a', plant: 'tulip', days: [5, 1, 1, 9, -1, 3] })).toEqual({ data: { name: 'a', plant: 'tulip', days: [1, 3, 5] } })
    expect(buildHabit({ name: 'a', plant: 'tulip', days: [0, 1, 2, 3, 4, 5, 6] })).toEqual({ data: { name: 'a', plant: 'tulip' } })
    expect(buildHabit({ name: 'a', plant: 'tulip', days: [] })).toEqual({ error: 'Pick at least one day' })
    expect(buildHabit({ name: 'a', plant: 'tulip', days: [9] })).toEqual({ error: 'Pick at least one day' })
  })
  it('validates target, unit, why, reminder, archived', () => {
    expect(buildHabit({ name: 'a', plant: 'cactus', target: 0 })).toEqual({ error: 'Daily goal must be from 1 to 20' })
    expect(buildHabit({ name: 'a', plant: 'cactus', target: 21 })).toEqual({ error: 'Daily goal must be from 1 to 20' })
    expect(buildHabit({ name: 'a', plant: 'cactus', target: 1.5 })).toEqual({ error: 'Daily goal must be from 1 to 20' })
    expect(buildHabit({ name: 'a', plant: 'cactus', target: 1 })).toEqual({ data: { name: 'a', plant: 'cactus' } })
    expect('error' in buildHabit({ name: 'a', plant: 'cactus', unit: 'u'.repeat(21) })).toBe(true)
    expect('error' in buildHabit({ name: 'a', plant: 'cactus', why: 'w'.repeat(201) })).toBe(true)
    expect(buildHabit({ name: 'a', plant: 'cactus', target: 8, unit: 'glasses', why: 'Feel good', reminderTime: '07:30', archived: true })).toEqual({
      data: { name: 'a', plant: 'cactus', target: 8, unit: 'glasses', why: 'Feel good', reminderTime: '07:30', archived: true },
    })
    expect(buildHabit({ name: 'a', plant: 'cactus', reminderTime: '7:30', archived: false })).toEqual({ data: { name: 'a', plant: 'cactus' } })
  })
  it('property: any success satisfies the contract', () => {
    fc.assert(
      fc.property(
        fc.record(
          {
            name: fc.string({ maxLength: 80 }),
            plant: fc.constantFrom('sunflower', 'tulip', 'daisy', 'rose', 'lavender', 'cactus', 'oak'),
            days: fc.array(fc.integer({ min: -2, max: 8 }), { maxLength: 10 }),
            target: fc.integer({ min: -2, max: 25 }),
            unit: fc.string({ maxLength: 30 }),
            why: fc.string({ maxLength: 220 }),
            reminderTime: fc.string({ maxLength: 6 }),
            archived: fc.boolean(),
          },
          { requiredKeys: [] },
        ),
        (input) => {
          const r = buildHabit(input as never)
          if ('error' in r) return true
          const d = r.data
          expect(d.name).toBe(d.name.trim())
          expect(d.name.length).toBeGreaterThanOrEqual(1)
          expect(d.name.length).toBeLessThanOrEqual(60)
          if (d.days) {
            expect(d.days.length).toBeGreaterThanOrEqual(1)
            expect(d.days.length).toBeLessThan(7)
            expect(d.days.every((x) => Number.isInteger(x) && x >= 0 && x <= 6)).toBe(true)
            expect([...d.days].sort((a, b) => a - b)).toEqual(d.days)
            expect(new Set(d.days).size).toBe(d.days.length)
          }
          if (d.target !== undefined) expect(d.target >= 2 && d.target <= 20).toBe(true)
          if (d.unit !== undefined) expect(d.unit.length >= 1 && d.unit.length <= 20).toBe(true)
          if (d.why !== undefined) expect(d.why.length >= 1 && d.why.length <= 200).toBe(true)
          if (d.reminderTime !== undefined) expect(d.reminderTime).toMatch(/^\d\d:\d\d$/)
          if ('archived' in d) expect(d.archived).toBe(true)
          return true
        },
      ),
    )
  })
})

describe('isDueOn / startDay', () => {
  it('honours days and the start day', () => {
    const h = habit({ days: [1, 3], date: '2025-06-10' }) // Mon, Wed
    expect(isDueOn(h, '2025-06-11')).toBe(true) // Wed
    expect(isDueOn(h, '2025-06-12')).toBe(false) // Thu
    expect(isDueOn(h, '2025-06-09')).toBe(false) // Mon before start
    expect(isDueOn(habit({ date: '2025-06-10' }), '2025-06-10')).toBe(true)
  })
  it('falls back to the local day of createdAt', () => {
    const created = new Date(2025, 5, 12, 10, 0).toISOString()
    expect(startDay({ date: null, createdAt: created })).toBe('2025-06-12')
    expect(startDay({ date: '2025-06-01', createdAt: created })).toBe('2025-06-01')
    expect(startDay({ date: null })).toBeNull()
  })
})

describe('streak', () => {
  it('an unfinished today does not break it', () => {
    expect(streak(habit(), logs(-1, -2, -3), TODAY)).toEqual({ current: 3, best: 3 })
    expect(streak(habit(), logs(0, -1, -2, -3), TODAY)).toEqual({ current: 4, best: 4 })
  })
  it('a missed due day breaks it', () => {
    expect(streak(habit(), logs(-1, -3, -4, -5), TODAY)).toEqual({ current: 1, best: 3 })
    expect(streak(habit(), logs(-2, -3), TODAY).current).toBe(0)
  })
  it('skips days that are not due', () => {
    // due Mon/Wed/Fri: -2 = Fri, -4 = Wed, -6 = Mon
    const h = habit({ days: [1, 3, 5] })
    expect(streak(h, logs(-2, -4, -6), TODAY)).toEqual({ current: 3, best: 3 })
  })
  it('needs the whole target', () => {
    const h = habit({ target: 2 })
    expect(streak(h, [log(day(-1), 1), log(day(-2), 2)], TODAY).current).toBe(0)
    expect(isDoneOn(h, [log(day(-1), 2)], day(-1))).toBe(true)
  })
  it('property: current <= best <= done due days', () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.integer({ min: -60, max: 0 })), fc.uniqueArray(fc.integer({ min: 0, max: 6 })), (offsets, dd) => {
        const h = habit({ days: dd.length ? dd : undefined })
        const ls = offsets.map((o) => log(day(o)))
        const s = streak(h, ls, TODAY)
        const doneDue = offsets.filter((o) => isDueOn(h, day(o))).length
        return s.current <= s.best && s.best <= doneDue
      }),
    )
  })
})

describe('completionRate', () => {
  it('is null with no due days', () => {
    expect(completionRate(habit({ date: day(1) }), [], TODAY)).toBeNull()
    expect(completionRate(habit({ date: TODAY }), [], TODAY)).toBeNull() // today not done, so not counted
  })
  it('counts done due days over due days, with today only when done', () => {
    const h = habit({ date: day(-3) }) // -3..0
    expect(completionRate(h, logs(-1, -2), TODAY)).toBeCloseTo(2 / 3)
    expect(completionRate(h, logs(0, -1), TODAY)).toBeCloseTo(2 / 4)
  })
  it('only counts from the start day and within the window', () => {
    expect(completionRate(habit({ date: day(-1) }), logs(-1), TODAY)).toBe(1)
    expect(completionRate(habit(), logs(-1, -2), TODAY, 2)).toBe(1)
  })
})

describe('growth', () => {
  it('stage boundaries', () => {
    const got = [0, 1, 2, 3, 6, 7, 13, 14, 99].map(growthStage)
    expect(got).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4])
  })
  it('totalDone counts fully done days of the habit', () => {
    const h = habit({ target: 2 })
    expect(totalDone(h, [log(day(-1), 2), log(day(-2), 1), log(day(-3), 2, 'other')])).toBe(1)
  })
})

describe('isThirsty', () => {
  it('needs a past completion and 3 missed due days since', () => {
    expect(isThirsty(habit(), logs(-10), TODAY)).toBe(true)
    expect(isThirsty(habit(), logs(-3), TODAY)).toBe(false)
    expect(isThirsty(habit(), logs(-2), TODAY)).toBe(false)
    expect(isThirsty(habit(), [], TODAY)).toBe(false)
  })
  it('ignores days that are not due', () => {
    const h = habit({ days: [1, 3, 5] }) // last due before Sunday: Fri(-2), Wed(-4), Mon(-6)
    expect(isThirsty(h, logs(-9), TODAY)).toBe(true)
    expect(isThirsty(h, logs(-6), TODAY)).toBe(false)
  })
  it('is not thirsty with fewer than 3 due days so far', () => {
    expect(isThirsty(habit({ date: day(-2) }), logs(-2), TODAY)).toBe(false)
  })
})

describe('todaySummary / scheduleLabel', () => {
  it('counts active habits due today and done', () => {
    const a = habit({ id: 'a' })
    const b = habit({ id: 'b', days: [1] }) // not due Sunday
    const c = habit({ id: 'c', archived: true })
    const d = habit({ id: 'd', target: 2 })
    const ls = [log(TODAY, 1, 'a'), log(TODAY, 1, 'd'), log(TODAY, 1, 'c')]
    expect(todaySummary([a, b, c, d], ls, TODAY)).toEqual({ due: 2, done: 1 })
  })
  it('labels schedules', () => {
    expect(scheduleLabel({})).toBe('Every day')
    expect(scheduleLabel({ days: [0, 1, 2, 3, 4, 5, 6] })).toBe('Every day')
    expect(scheduleLabel({ days: [1, 2, 3, 4, 5] })).toBe('Weekdays')
    expect(scheduleLabel({ days: [6, 0] })).toBe('Weekends')
    expect(scheduleLabel({ days: [5, 1, 3] })).toBe('Mon, Wed, Fri')
  })
})
