import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { addDays, parseISO, toISO } from '../lib/dates'
import {
  MIN_SLEEP_NIGHTS,
  SLEEP_GOAL_MAX,
  SLEEP_GOAL_MIN,
  averageBedtime,
  bedtimeSpread,
  fromMinutes,
  isHHMM,
  prepareSleep,
  sleepClientId,
  sleepDuration,
  sleepInsights,
  sleepReaction,
  summarise,
  toMinutes,
  validGoal,
  type SleepEntry,
} from '../lib/sleep'
import { DIAGNOSTIC_WORDS } from '../lib/wellness'

const RUNS = { numRuns: 150 }
const TODAY = '2025-06-30'
const day = (n: number) => toISO(addDays(parseISO(TODAY), n))
const hhmm = fc.integer({ min: 0, max: 1439 }).map(fromMinutes)
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

const entryArb = fc.record({
  off: fc.integer({ min: -20, max: 0 }),
  bed: hhmm,
  wake: hhmm,
  quality: fc.option(fc.integer({ min: 1, max: 5 }), { nil: undefined }),
  energy: fc.option(fc.integer({ min: 1, max: 5 }), { nil: undefined }),
})
const toEntries = (xs: { off: number; bed: string; wake: string; quality?: number; energy?: number }[]): SleepEntry[] => {
  const seen = new Set<number>()
  const out: SleepEntry[] = []
  for (const x of xs) {
    const d = sleepDuration(x.bed, x.wake)
    if (d === null || seen.has(x.off)) continue
    seen.add(x.off)
    out.push({ id: `s${x.off}`, date: day(x.off), bedTime: x.bed, wakeTime: x.wake, durationMin: d, quality: x.quality, morningEnergy: x.energy })
  }
  return out
}

describe('sleepDuration', () => {
  it('examples incl. midnight wrap', () => {
    expect(sleepDuration('23:00', '07:00')).toBe(480)
    expect(sleepDuration('00:30', '07:30')).toBe(420)
    expect(sleepDuration('23:50', '00:10')).toBe(20)
    expect(sleepDuration('22:00', '22:00')).toBeNull()
    expect(sleepDuration('25:00', '07:00')).toBeNull()
  })
  it('property: equals the contract formula for all HH:mm pairs; never 0', () => {
    fc.assert(
      fc.property(hhmm, hhmm, (bed, wake) => {
        const expected = (toMinutes(wake) - toMinutes(bed) + 1440) % 1440
        const d = sleepDuration(bed, wake)
        if (expected === 0) expect(d).toBeNull()
        else expect(d).toBe(expected)
        expect(d === null || (d >= 1 && d <= 1439)).toBe(true)
      }),
      RUNS,
    )
  })
  it('property: toMinutes/fromMinutes round-trip', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 1439 }), (m) => { expect(toMinutes(fromMinutes(m))).toBe(m) }), RUNS)
    fc.assert(fc.property(fc.integer({ min: -5000, max: 5000 }), (m) => { expect(fromMinutes(m)).toMatch(HHMM) }), RUNS)
  })
})

describe('prepareSleep', () => {
  it('property: accepted data satisfies the contract; same times never accepted', () => {
    fc.assert(
      fc.property(
        fc.oneof(hhmm, fc.string({ maxLength: 6 })),
        fc.oneof(hhmm, fc.string({ maxLength: 6 })),
        fc.option(fc.integer({ min: -2, max: 8 }), { nil: undefined }),
        fc.option(fc.integer({ min: -2, max: 8 }), { nil: undefined }),
        fc.oneof(fc.integer({ min: -5, max: 30 }).map(String), fc.string({ maxLength: 4 })),
        fc.string({ maxLength: 1100 }),
        (bedTime, wakeTime, quality, morningEnergy, awakenings, notes) => {
          const r = prepareSleep({ bedTime, wakeTime, quality, morningEnergy, awakenings, notes })
          if ('error' in r) return
          const d = r.data
          expect(d.bedTime).toMatch(HHMM)
          expect(d.wakeTime).toMatch(HHMM)
          expect(d.bedTime).not.toBe(d.wakeTime)
          expect(d.durationMin).toBe((toMinutes(d.wakeTime) - toMinutes(d.bedTime) + 1440) % 1440)
          expect(d.durationMin).toBeGreaterThanOrEqual(1)
          for (const k of ['quality', 'morningEnergy'] as const) if (d[k] !== undefined) expect(d[k]! >= 1 && d[k]! <= 5 && Number.isInteger(d[k])).toBe(true)
          if (d.awakenings !== undefined) expect(Number.isInteger(d.awakenings) && d.awakenings >= 0 && d.awakenings <= 20).toBe(true)
          if (d.notes !== undefined) expect(d.notes.length).toBeLessThanOrEqual(1000)
        },
      ),
      RUNS,
    )
  })
  it('rejects bad input', () => {
    expect('error' in prepareSleep({ bedTime: '22:00', wakeTime: '22:00' })).toBe(true)
    expect('error' in prepareSleep({ bedTime: '', wakeTime: '07:00' })).toBe(true)
    expect('error' in prepareSleep({ bedTime: '22:00', wakeTime: '07:00', awakenings: '21' })).toBe(true)
    expect('error' in prepareSleep({ bedTime: '22:00', wakeTime: '07:00', awakenings: '1.5' })).toBe(true)
    expect('error' in prepareSleep({ bedTime: '22:00', wakeTime: '07:00', notes: 'x'.repeat(1001) })).toBe(true)
    expect('error' in prepareSleep({ bedTime: '22:00', wakeTime: '07:00', quality: 6 })).toBe(true)
    expect('error' in prepareSleep({ bedTime: '22:00', wakeTime: '07:00', morningEnergy: 0 })).toBe(true)
    expect('data' in prepareSleep({ bedTime: '22:00', wakeTime: '07:00', quality: 5, morningEnergy: 1, awakenings: '20' })).toBe(true)
  })
  it('goal bounds and client id', () => {
    expect(validGoal(SLEEP_GOAL_MIN)).toBe(true)
    expect(validGoal(SLEEP_GOAL_MAX)).toBe(true)
    expect(validGoal(239)).toBe(false)
    expect(validGoal(721)).toBe(false)
    expect(validGoal(480.5)).toBe(false)
    expect(sleepClientId('2025-06-30')).toBe('sleep-2025-06-30')
    expect(isHHMM('24:00')).toBe(false)
  })
})

describe('bedtime consistency', () => {
  it('is wrap-aware', () => {
    expect(bedtimeSpread(['23:50', '00:10'])).toBeCloseTo(10, 5) // std dev of two times 20 minutes apart
    expect(bedtimeSpread(['23:50', '23:50'])).toBe(0)
    expect(bedtimeSpread(['22:00'])).toBeNull()
    expect(averageBedtime(['23:50', '00:10'])).toBe('00:00')
  })
  it('property: two bedtimes d minutes apart across midnight spread by d/2', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 600 }), fc.integer({ min: 0, max: 600 }), (a, b) => {
        const t1 = fromMinutes(-a - 1 + 0) // evening side (before midnight)
        const t2 = fromMinutes(b)
        const gap = a + 1 + b
        expect(bedtimeSpread([t1, t2])).toBeCloseTo(gap / 2, 5)
      }),
      RUNS,
    )
  })
  it('property: spread is non-negative and order independent; average is a valid time', () => {
    fc.assert(
      fc.property(fc.array(hhmm, { minLength: 2, maxLength: 12 }), (ts) => {
        const s = bedtimeSpread(ts)!
        expect(s).toBeGreaterThanOrEqual(0)
        expect(bedtimeSpread([...ts].reverse())).toBeCloseTo(s, 6)
        expect(averageBedtime(ts)).toMatch(HHMM)
      }),
      RUNS,
    )
  })
})

describe('summarise', () => {
  it('property: averages within min/max, counts bounded by nights', () => {
    fc.assert(
      fc.property(fc.array(entryArb, { maxLength: 25 }), fc.integer({ min: SLEEP_GOAL_MIN, max: SLEEP_GOAL_MAX }), fc.constantFrom(7, 14, 30), (xs, goal, n) => {
        const s = summarise(toEntries(xs), TODAY, n, goal)
        expect(s.days).toHaveLength(n)
        expect(s.goalMetNights).toBeLessThanOrEqual(s.nights)
        expect(s.nights).toBeLessThanOrEqual(n)
        if (s.nights === 0) {
          expect(s.avgDurationMin).toBeNull()
          expect(s.goalMetNights).toBe(0)
        } else {
          expect(s.avgDurationMin!).toBeGreaterThanOrEqual(s.minDurationMin! - 1e-9)
          expect(s.avgDurationMin!).toBeLessThanOrEqual(s.maxDurationMin! + 1e-9)
        }
        if (s.avgQuality !== null) {
          expect(s.avgQuality).toBeGreaterThanOrEqual(1)
          expect(s.avgQuality).toBeLessThanOrEqual(5)
        }
      }),
      RUNS,
    )
  })
  it('ignores nights outside the window', () => {
    const e: SleepEntry = { id: 'a', date: day(-10), bedTime: '23:00', wakeTime: '07:00', durationMin: 480 }
    expect(summarise([e], TODAY, 7, 480).nights).toBe(0)
    expect(summarise([e], TODAY, 14, 480).goalMetNights).toBe(1)
  })
})

describe('sleepInsights and reaction', () => {
  it('needs the minimum nights', () => {
    const mk = (n: number): SleepEntry[] => Array.from({ length: n }, (_, i) => ({ id: `${i}`, date: day(-i), bedTime: '23:00', wakeTime: '07:00', durationMin: 480 }))
    expect(sleepInsights(mk(MIN_SLEEP_NIGHTS - 1), TODAY, 480)).toEqual([])
    expect(sleepInsights(mk(MIN_SLEEP_NIGHTS), TODAY, 480).length).toBeGreaterThan(0)
  })
  it('property: insights only with enough nights and never diagnostic', () => {
    fc.assert(
      fc.property(fc.array(entryArb, { maxLength: 25 }), fc.integer({ min: SLEEP_GOAL_MIN, max: SLEEP_GOAL_MAX }), (xs, goal) => {
        const entries = toEntries(xs)
        const out = sleepInsights(entries, TODAY, goal)
        if (summarise(entries, TODAY, 14, goal).nights < MIN_SLEEP_NIGHTS) expect(out).toEqual([])
        for (const i of out) expect(i.text).not.toMatch(DIAGNOSTIC_WORDS)
      }),
      RUNS,
    )
  })
  it('bunny mapping', () => {
    expect(sleepReaction(undefined)).toBeNull()
    expect(sleepReaction(3)).toBeNull()
    expect(sleepReaction(4)?.state).toBe('happy')
    expect(sleepReaction(5)?.state).toBe('happy')
    expect(sleepReaction(1)?.state).toBe('sleepy')
    expect(sleepReaction(2)?.state).toBe('sleepy')
    for (const q of [1, 2, 4, 5]) expect(sleepReaction(q)!.line).not.toMatch(DIAGNOSTIC_WORDS)
  })
})
