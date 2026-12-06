import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { addDays, parseISO, toISO } from '../lib/dates'
import { ROUTINES, ROUTINE_CATEGORIES } from '../data/routines'
import {
  ACTIVITY_CATEGORIES,
  GOAL_LIMITS,
  INTENSITIES,
  STEP_LENGTH_M,
  crossedGoal,
  dayActivities,
  estimateDistanceKm,
  fitnessReaction,
  goalProgress,
  lowEnergyToday,
  mmss,
  prepareActivity,
  prepareSteps,
  stepIndexAt,
  suggestRoutines,
  validGoals,
  weekStats,
  weeklyBuckets,
  type ActivityEntry,
  type DayActivity,
} from '../lib/fitness'

const RUNS = { numRuns: 150 }
const TODAY = '2025-06-30'
const day = (n: number) => toISO(addDays(parseISO(TODAY), n))
const ID_RE = /^[a-z0-9-]{1,40}$/

describe('distance and goals', () => {
  it('property: distance estimate is linear (to rounding) and non-negative', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1000, max: 100000 }), (s) => {
        const km = estimateDistanceKm(s)
        expect(km).toBeGreaterThanOrEqual(0)
        expect(Math.abs(km - (Math.max(0, s) * STEP_LENGTH_M) / 1000)).toBeLessThanOrEqual(0.0051)
      }),
      RUNS,
    )
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 50000 }), fc.integer({ min: 0, max: 50000 }), (a, b) => {
        expect(estimateDistanceKm(a + b)).toBeCloseTo(estimateDistanceKm(a) + estimateDistanceKm(b), 1)
        expect(estimateDistanceKm(a)).toBeLessThanOrEqual(estimateDistanceKm(a + b))
      }),
      RUNS,
    )
  })
  it('property: goalProgress is clamped to 0..1 and never NaN', () => {
    fc.assert(
      fc.property(fc.double({ noDefaultInfinity: false }), fc.double({ noDefaultInfinity: false }), (v, g) => {
        const p = goalProgress(v, g)
        expect(Number.isNaN(p)).toBe(false)
        expect(p).toBeGreaterThanOrEqual(0)
        expect(p).toBeLessThanOrEqual(1)
      }),
      RUNS,
    )
    expect(goalProgress(3500, 7000)).toBe(0.5)
    expect(goalProgress(10, 0)).toBe(0)
  })
  it('property: crossedGoal only on the crossing', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 20000 }), fc.integer({ min: 0, max: 20000 }), fc.integer({ min: 1000, max: 20000 }), (b, a, g) => {
        const c = crossedGoal(b, a, g)
        expect(c).toBe(b < g && a >= g)
        if (b >= g) expect(c).toBe(false)
        if (a < g) expect(c).toBe(false)
      }),
      RUNS,
    )
  })
  it('validGoals matches the profile limits', () => {
    expect(validGoals({ stepsPerDay: 1000, activeMinPerWeek: 30, workoutsPerWeek: 0 })).toBe(true)
    expect(validGoals({ stepsPerDay: 50000, activeMinPerWeek: 1500, workoutsPerWeek: 21 })).toBe(true)
    fc.assert(
      fc.property(fc.integer({ min: -5, max: 60000 }), fc.integer({ min: -5, max: 2000 }), fc.integer({ min: -5, max: 30 }), (s, m, w) => {
        const ok = s >= GOAL_LIMITS.stepsPerDay[0] && s <= 50000 && m >= 30 && m <= 1500 && w >= 0 && w <= 21
        expect(validGoals({ stepsPerDay: s, activeMinPerWeek: m, workoutsPerWeek: w })).toBe(ok)
      }),
      RUNS,
    )
    expect(validGoals({ stepsPerDay: 1000.5, activeMinPerWeek: 30, workoutsPerWeek: 0 })).toBe(false)
  })
})

describe('weekly buckets and stats', () => {
  const actArb = fc.record({ off: fc.integer({ min: -60, max: 0 }), durationMin: fc.integer({ min: 1, max: 600 }) })
  it('property: buckets partition the days; stats sum', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 8 }),
        fc.array(actArb, { maxLength: 30 }),
        fc.array(fc.tuple(fc.integer({ min: -60, max: 0 }), fc.integer({ min: 0, max: 30000 })), { maxLength: 40 }),
        (weeks, acts, stepsRaw) => {
          const entries: ActivityEntry[] = acts.map((a, i) => ({ id: `${i}`, date: day(a.off), category: 'walking', name: 'w', durationMin: a.durationMin }))
          const steps = new Map(stepsRaw.map(([o, s]) => [day(o), s]))
          const all = Array.from({ length: weeks * 7 }, (_, i) => day(i - (weeks * 7 - 1)))
          const byDate = new Map(dayActivities(all, steps, entries).map((d) => [d.date, d]))
          const buckets = weeklyBuckets(TODAY, weeks, byDate)
          expect(buckets).toHaveLength(weeks)
          const flat = buckets.flatMap((b) => b.days)
          expect(flat).toEqual(all)
          expect(new Set(flat).size).toBe(flat.length)
          for (const b of buckets) expect(b.days).toHaveLength(7)
          expect(buckets.reduce((s, b) => s + b.stats.activeMin, 0)).toBe(entries.filter((e) => all.includes(e.date)).reduce((s, e) => s + e.durationMin, 0))
          expect(buckets.reduce((s, b) => s + b.stats.workouts, 0)).toBe(entries.filter((e) => all.includes(e.date)).length)
        },
      ),
      RUNS,
    )
  })
  it('property: weekStats sums and averages', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ steps: fc.option(fc.integer({ min: 0, max: 100000 }), { nil: null }), activeMin: fc.integer({ min: 0, max: 900 }), workouts: fc.integer({ min: 0, max: 5 }) }), { maxLength: 7 }),
        (rows) => {
          const days: DayActivity[] = rows.map((r, i) => ({ date: day(-i), ...r }))
          const s = weekStats(days)
          expect(s.activeMin).toBe(days.reduce((a, d) => a + d.activeMin, 0))
          expect(s.workouts).toBe(days.reduce((a, d) => a + d.workouts, 0))
          const st = days.map((d) => d.steps).filter((v): v is number => v !== null)
          expect(s.daysWithSteps).toBe(st.length)
          if (st.length === 0) expect(s.avgSteps).toBeNull()
          else {
            expect(s.avgSteps!).toBeGreaterThanOrEqual(Math.min(...st) - 1e-9)
            expect(s.avgSteps!).toBeLessThanOrEqual(Math.max(...st) + 1e-9)
          }
        },
      ),
      RUNS,
    )
  })
})

describe('routines', () => {
  it('data matches the server contract', () => {
    expect(ROUTINES.length).toBeGreaterThanOrEqual(15)
    expect(ROUTINES.length).toBeLessThanOrEqual(24)
    const ids = new Set<string>()
    const cats = ROUTINE_CATEGORIES.map((c) => c.id)
    for (const r of ROUTINES) {
      expect(r.id).toMatch(ID_RE)
      expect(ids.has(r.id)).toBe(false)
      ids.add(r.id)
      expect(ACTIVITY_CATEGORIES).toContain(r.category)
      expect(INTENSITIES).toContain(r.intensity)
      expect(Number.isInteger(r.durationMin) && r.durationMin >= 1 && r.durationMin <= 600).toBe(true)
      expect(r.steps.length).toBeGreaterThan(0)
      for (const s of r.steps) expect(s.trim().length).toBeGreaterThan(0)
      expect(r.title.length >= 1 && r.title.length <= 120).toBe(true)
    }
    expect(cats).toHaveLength(6)
    for (const c of cats) expect(ROUTINES.some((r) => r.category === c)).toBe(true)
  })
  it('lowEnergyToday', () => {
    expect(lowEnergyToday({ moods: ['tired'] })).toBe(true)
    expect(lowEnergyToday({ moods: ['sad'] })).toBe(true)
    expect(lowEnergyToday({ energy: 2 })).toBe(true)
    expect(lowEnergyToday({ energy: 3, moods: ['happy'] })).toBe(false)
    expect(lowEnergyToday({})).toBe(false)
  })
  it('property: low energy suggests only gentle routines; category filter honoured', () => {
    fc.assert(
      fc.property(fc.option(fc.constantFrom(...ROUTINE_CATEGORIES.map((c) => c.id)), { nil: undefined }), (cat) => {
        const low = suggestRoutines(true, cat)
        for (const r of low) {
          expect(r.gentle).toBe(true)
          if (cat) expect(r.category).toBe(cat)
        }
        expect(low.length).toBeGreaterThan(0)
        const all = suggestRoutines(false, cat)
        expect(all.length).toBe(ROUTINES.filter((r) => !cat || r.category === cat).length)
        for (const r of low) expect(all).toContain(r)
      }),
      RUNS,
    )
  })
  it('property: lowEnergy flag matches the inputs', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom('happy', 'tired', 'sad', 'calm', 'okay'), { maxLength: 4 }), fc.option(fc.integer({ min: 1, max: 5 }), { nil: undefined }), (moods, energy) => {
        const expected = moods.some((m) => m === 'tired' || m === 'sad') || (energy !== undefined && energy <= 2)
        expect(lowEnergyToday({ moods, energy })).toBe(expected)
      }),
      RUNS,
    )
  })
})

describe('prepareSteps', () => {
  it('examples', () => {
    expect(prepareSteps('8000', '')).toEqual({ data: { steps: 8000, source: 'manual' } })
    expect(prepareSteps('0', '5.5')).toEqual({ data: { steps: 0, source: 'manual', distanceKm: 5.5 } })
    for (const [s, k] of [['', ''], ['100001', ''], ['-1', ''], ['1.5', ''], ['abc', ''], ['100', '200.1'], ['100', '-1'], ['100', 'x']]) {
      expect('error' in prepareSteps(s, k)).toBe(true)
    }
  })
  it('property: accepted data satisfies the contract and out-of-range is rejected', () => {
    fc.assert(
      fc.property(fc.oneof(fc.integer({ min: -10, max: 100100 }).map(String), fc.string({ maxLength: 8 })), fc.oneof(fc.double({ min: -5, max: 250 }).map(String), fc.string({ maxLength: 6 })), (s, k) => {
        const r = prepareSteps(s, k)
        if ('error' in r) return
        expect(Number.isInteger(r.data.steps) && r.data.steps >= 0 && r.data.steps <= 100000).toBe(true)
        if (r.data.distanceKm !== undefined) expect(r.data.distanceKm >= 0 && r.data.distanceKm <= 200).toBe(true)
        expect(['manual', 'device']).toContain(r.data.source)
      }),
      RUNS,
    )
    fc.assert(
      fc.property(fc.integer({ min: 100001, max: 10_000_000 }), (n) => { expect('error' in prepareSteps(String(n), '')).toBe(true) }),
      RUNS,
    )
  })
})

describe('prepareActivity', () => {
  const base = { category: 'yoga' as const, name: 'Flow', durationMin: '20', distanceKm: '', notes: '' }
  it('examples', () => {
    expect(prepareActivity(base)).toEqual({ data: { category: 'yoga', name: 'Flow', durationMin: 20 } })
    for (const bad of [{ name: '  ' }, { name: 'x'.repeat(121) }, { durationMin: '0' }, { durationMin: '601' }, { durationMin: '1.5' }, { durationMin: '' }, { durationMin: ' ' }, { distanceKm: '201' }, { distanceKm: '-1' }, { notes: 'x'.repeat(1001) }, { routineId: 'Bad_Id' }, { routineId: 'x'.repeat(41) }, { category: 'swimming' as never }, { intensity: 'extreme' as never }]) {
      expect('error' in prepareActivity({ ...base, ...bad })).toBe(true)
    }
    expect('data' in prepareActivity({ ...base, routineId: 'easy-stroll', intensity: 'vigorous', durationMin: '600', name: 'x'.repeat(120) })).toBe(true)
  })
  it('property: accepted data satisfies the contract', () => {
    fc.assert(
      fc.property(
        fc.record({
          category: fc.oneof(fc.constantFrom(...ACTIVITY_CATEGORIES), fc.string({ maxLength: 8 })),
          name: fc.string({ maxLength: 130 }),
          durationMin: fc.oneof(fc.integer({ min: -5, max: 700 }).map(String), fc.string({ maxLength: 5 })),
          intensity: fc.option(fc.oneof(fc.constantFrom(...INTENSITIES), fc.string({ maxLength: 8 })), { nil: undefined }),
          distanceKm: fc.oneof(fc.constant(''), fc.double({ min: -5, max: 250 }).map(String)),
          notes: fc.string({ maxLength: 1100 }),
          routineId: fc.option(fc.oneof(fc.constantFrom(...ROUTINES.map((r) => r.id)), fc.string({ maxLength: 50 })), { nil: undefined }),
        }),
        (f) => {
          const r = prepareActivity(f as never)
          if ('error' in r) return
          const d = r.data
          expect(ACTIVITY_CATEGORIES).toContain(d.category)
          expect(d.name.length >= 1 && d.name.length <= 120).toBe(true)
          expect(Number.isInteger(d.durationMin) && d.durationMin >= 1 && d.durationMin <= 600).toBe(true)
          if (d.intensity !== undefined) expect(INTENSITIES).toContain(d.intensity)
          if (d.distanceKm !== undefined) expect(d.distanceKm >= 0 && d.distanceKm <= 200).toBe(true)
          if (d.routineId !== undefined) expect(d.routineId).toMatch(ID_RE)
          if (d.notes !== undefined) expect(d.notes.length).toBeLessThanOrEqual(1000)
        },
      ),
      RUNS,
    )
  })
})

describe('timer helpers and reaction', () => {
  it('mmss', () => {
    expect(mmss(0)).toBe('0:00')
    expect(mmss(75)).toBe('1:15')
    expect(mmss(-4)).toBe('0:00')
  })
  it('property: stepIndexAt is always a valid index and monotonic', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 3600 }), fc.integer({ min: -10, max: 4000 }), fc.integer({ min: 0, max: 100 }), (steps, total, el, extra) => {
        const i = stepIndexAt(el, total, steps)
        expect(i).toBeGreaterThanOrEqual(0)
        expect(i).toBeLessThan(steps)
        expect(stepIndexAt(el + extra, total, steps)).toBeGreaterThanOrEqual(i)
      }),
      RUNS,
    )
    expect(stepIndexAt(5, 0, 4)).toBe(0)
  })
  it('property: fitnessReaction is excited at 30+ minutes, otherwise motivational', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 600 }), (m) => {
        const r = fitnessReaction(m)
        expect(r.state).toBe(m >= 30 ? 'excited' : 'motivational')
        expect(r.line.length).toBeGreaterThan(0)
      }),
      RUNS,
    )
  })
})
