import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { addDays, parseISO, toISO } from '../lib/dates'
import { activityEntries, avgOf, buildDaily, overlayEntries, type DailySources } from '../lib/daily'
import type { WellnessEntry } from '../lib/wellness'

const RUNS = { numRuns: 150 }
const TODAY = '2025-06-30'
const day = (n: number) => toISO(addDays(parseISO(TODAY), n))
const DAYS = Array.from({ length: 10 }, (_, i) => day(i - 9))
const off = fc.integer({ min: -9, max: 0 })
const opt = (a: fc.Arbitrary<number>) => fc.option(a, { nil: undefined })

const wellArb = fc.array(fc.record({ o: off, sleepHours: opt(fc.integer({ min: 0, max: 14 })), steps: opt(fc.integer({ min: 0, max: 30000 })), exerciseMin: opt(fc.integer({ min: 0, max: 300 })) }), { maxLength: 10 })
const srcArb = fc.record({
  sleep: fc.array(fc.record({ o: off, durationMin: fc.integer({ min: 1, max: 1439 }) }), { maxLength: 10 }),
  steps: fc.array(fc.record({ o: off, steps: fc.integer({ min: 0, max: 100000 }) }), { maxLength: 10 }),
  activities: fc.array(fc.record({ o: off, durationMin: fc.integer({ min: 1, max: 600 }) }), { maxLength: 15 }),
})
const build = (w: { o: number; sleepHours?: number; steps?: number; exerciseMin?: number }[], s: { sleep: { o: number; durationMin: number }[]; steps: { o: number; steps: number }[]; activities: { o: number; durationMin: number }[] }) => {
  const seen = new Set<number>()
  const wellness: WellnessEntry[] = []
  for (const x of w) {
    if (seen.has(x.o)) continue
    seen.add(x.o)
    wellness.push({ date: day(x.o), sleepHours: x.sleepHours, steps: x.steps, exerciseMin: x.exerciseMin } as WellnessEntry)
  }
  const src: DailySources = {
    sleep: s.sleep.map((x) => ({ date: day(x.o), durationMin: x.durationMin })),
    steps: s.steps.map((x) => ({ date: day(x.o), steps: x.steps })),
    activities: s.activities.map((x) => ({ date: day(x.o), durationMin: x.durationMin })),
  }
  return { wellness, src }
}

describe('buildDaily', () => {
  it('example: dedicated logs win, wellness fills the gaps', () => {
    const wellness = [
      { date: '2025-06-29', sleepHours: 6, steps: 1000, exerciseMin: 10 },
      { date: '2025-06-30', sleepHours: 7, steps: 2000, exerciseMin: 20 },
    ] as WellnessEntry[]
    const p = buildDaily(['2025-06-29', '2025-06-30'], wellness, {
      sleep: [{ date: '2025-06-30', durationMin: 480 }],
      steps: [],
      activities: [{ date: '2025-06-30', durationMin: 15 }, { date: '2025-06-30', durationMin: 30 }],
    })
    expect(p[0]).toEqual({ date: '2025-06-29', sleepHours: 6, steps: 1000, activeMin: 10 })
    expect(p[1]).toEqual({ date: '2025-06-30', sleepHours: 8, steps: 2000, activeMin: 45 })
  })
  it('property: per metric and day, the dedicated log wins; fallback only without one; no double counting', () => {
    fc.assert(
      fc.property(wellArb, srcArb, (w, s) => {
        const { wellness, src } = build(w, s)
        const pts = buildDaily(DAYS, wellness, src)
        expect(pts.map((p) => p.date)).toEqual(DAYS)
        for (const p of pts) {
          const e = wellness.find((x) => x.date === p.date)
          const sl = src.sleep.filter((x) => x.date === p.date)
          const st = src.steps.filter((x) => x.date === p.date)
          const ac = src.activities.filter((x) => x.date === p.date)
          if (sl.length) expect(p.sleepHours).toBe(sl[sl.length - 1].durationMin / 60)
          else expect(p.sleepHours).toBe(e?.sleepHours ?? null)
          if (st.length) expect(p.steps).toBe(st[st.length - 1].steps)
          else expect(p.steps).toBe(e?.steps ?? null)
          if (ac.length) expect(p.activeMin).toBe(ac.reduce((a, b) => a + b.durationMin, 0))
          else expect(p.activeMin).toBe(e?.exerciseMin ?? null)
          for (const v of [p.sleepHours, p.steps, p.activeMin]) if (v !== null) expect(v).toBeGreaterThanOrEqual(0)
        }
      }),
      RUNS,
    )
  })
  it('property: overlay never adds a wellness_log value on top of a dedicated log', () => {
    fc.assert(
      fc.property(wellArb, srcArb, (w, s) => {
        const { wellness, src } = build(w, s)
        const pts = buildDaily(DAYS, wellness, src)
        const over = overlayEntries(wellness, pts)
        expect(over).toHaveLength(wellness.length)
        for (const e of over) {
          const p = pts.find((x) => x.date === e.date)!
          if (p.steps !== null) expect(e.steps).toBe(p.steps)
          if (p.activeMin !== null) expect(e.exerciseMin).toBe(p.activeMin)
        }
        const act = activityEntries(wellness, pts)
        const dates = act.map((e) => e.date)
        expect(new Set(dates).size).toBe(dates.length)
        for (const e of act) for (const v of [e.sleepHours, e.steps, e.exerciseMin]) if (v !== undefined) expect(v).toBeGreaterThanOrEqual(0)
      }),
      RUNS,
    )
  })
  it('avgOf ignores nulls and stays within range', () => {
    expect(avgOf([null, null])).toBeNull()
    fc.assert(
      fc.property(fc.array(fc.option(fc.integer({ min: 0, max: 1000 }), { nil: null }), { maxLength: 12 }), (xs) => {
        const a = avgOf(xs)
        const v = xs.filter((x): x is number => x !== null)
        if (!v.length) expect(a).toBeNull()
        else {
          expect(a!).toBeGreaterThanOrEqual(Math.min(...v) - 1e-9)
          expect(a!).toBeLessThanOrEqual(Math.max(...v) + 1e-9)
        }
      }),
      RUNS,
    )
  })
})
