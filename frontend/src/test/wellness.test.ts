import fc from 'fast-check'
import { EDUCATION } from '../data/education'
import { addDays, parseISO, toISO } from '../lib/dates'
import {
  DIAGNOSTIC_WORDS,
  INSIGHT_WINDOW_DAYS,
  LAB_TESTS,
  METRICS,
  METRIC_INFO,
  MIN_INSIGHT_DAYS,
  checkInStreak,
  cleanWellness,
  forHub,
  groupLabs,
  insights,
  metricValue,
  monthlyTrend,
  recommendations,
  splitAppointments,
  typicalRange,
  weeklySummary,
  weightSummary,
  windowDays,
  type AppointmentEntry,
  type LabEntry,
  type WellnessEntry,
} from '../lib/wellness'

const TODAY = '2025-06-30'
const day = (n: number) => toISO(addDays(parseISO(TODAY), n))

const valueArb = (m: (typeof METRICS)[number]) => {
  const { min, max, integer } = METRIC_INFO[m]
  return integer ? fc.integer({ min, max }) : fc.integer({ min: min * 4, max: max * 4 }).map((n) => n / 4)
}
const entryArb: fc.Arbitrary<WellnessEntry> = fc
  .record({
    offset: fc.integer({ min: -60, max: 0 }),
    energy: fc.option(valueArb('energy'), { nil: undefined }),
    sleepHours: fc.option(valueArb('sleepHours'), { nil: undefined }),
    exerciseMin: fc.option(valueArb('exerciseMin'), { nil: undefined }),
    steps: fc.option(valueArb('steps'), { nil: undefined }),
    bloating: fc.option(valueArb('bloating'), { nil: undefined }),
    veg: fc.option(valueArb('veg'), { nil: undefined }),
    sugaryDrinks: fc.option(valueArb('sugaryDrinks'), { nil: undefined }),
  })
  .map(({ offset, veg, sugaryDrinks, ...rest }) => ({
    date: day(offset),
    ...rest,
    nutrition: { veg, sugaryDrinks },
  }))
const entriesArb = fc.array(entryArb, { maxLength: 60 })

describe('windowDays', () => {
  it('lists n consecutive days ending on the end day', () => {
    expect(windowDays('2025-03-02', 3)).toEqual(['2025-02-28', '2025-03-01', '2025-03-02'])
    expect(windowDays(TODAY, 0)).toEqual([])
  })
})

describe('cleanWellness / metricValue', () => {
  it('drops out of range and non numeric values and keeps valid ones', () => {
    const c = cleanWellness({ energy: 9, sleepHours: 7.5, acne: -1, steps: 'x' as unknown as number, mood: 'nope', nutrition: { veg: 3, friedMeals: 99 }, notes: '  hi  ' })
    expect(c).toEqual({ sleepHours: 7.5, nutrition: { veg: 3 }, notes: 'hi' })
    expect(metricValue({ nutrition: { veg: 2 } }, 'veg')).toBe(2)
    expect(metricValue({}, 'energy')).toBeUndefined()
  })
})

describe('weeklySummary', () => {
  it('averages and counts the last 7 days against the 7 before', () => {
    const entries: WellnessEntry[] = [
      { date: day(0), energy: 4, exerciseMin: 30 },
      { date: day(-3), energy: 2 },
      { date: day(-6), energy: 3 },
      { date: day(-7), energy: 1 },
      { date: day(-13), energy: 5 },
      { date: day(-14), energy: 5 },
    ]
    const w = weeklySummary(entries, TODAY)
    expect(w.current.stats.energy).toEqual({ avg: 3, count: 3 })
    expect(w.current.stats.exerciseMin).toEqual({ avg: 30, count: 1 })
    expect(w.current.loggedDays).toBe(3)
    expect(w.previous.stats.energy).toEqual({ avg: 3, count: 2 })
    expect(w.previous.stats.sleepHours).toEqual({ avg: null, count: 0 })
  })
  it('keeps every average within the min and max of the values it used', () => {
    fc.assert(
      fc.property(entriesArb, (entries) => {
        const w = weeklySummary(entries, TODAY)
        for (const part of [w.current, w.previous]) {
          for (const m of METRICS) {
            const s = part.stats[m]
            if (s.avg === null) {
              expect(s.count).toBe(0)
              continue
            }
            expect(s.avg).toBeGreaterThanOrEqual(METRIC_INFO[m].min - 1e-9)
            expect(s.avg).toBeLessThanOrEqual(METRIC_INFO[m].max + 1e-9)
          }
          expect(part.loggedDays).toBeLessThanOrEqual(7)
        }
      }),
    )
  })
})

describe('monthlyTrend', () => {
  it('splits time into contiguous 7 day buckets ending today', () => {
    const t = monthlyTrend([], 'energy', TODAY, 5)
    expect(t).toHaveLength(5)
    expect(t[4].end).toBe(TODAY)
    expect(t[0].start).toBe(day(-34))
    for (let i = 1; i < t.length; i++) expect(t[i].start).toBe(day(0 - 7 * (4 - i) - 6))
  })
  it('buckets partition the days: no day is counted twice or lost', () => {
    fc.assert(
      fc.property(entriesArb, fc.integer({ min: 4, max: 5 }), (entries, weeks) => {
        const t = monthlyTrend(entries, 'energy', TODAY, weeks)
        expect(t).toHaveLength(weeks)
        const days = t.flatMap((b) => windowDays(b.end, 7))
        expect(new Set(days).size).toBe(weeks * 7)
        expect(days).toEqual(windowDays(TODAY, weeks * 7))
        const inRange = new Map<string, WellnessEntry>()
        for (const e of entries) if (days.includes(e.date)) inRange.set(e.date, e)
        const expected = [...inRange.values()].filter((e) => metricValue(e, 'energy') !== undefined).length
        expect(t.reduce((s, b) => s + b.count, 0)).toBe(expected)
        for (const b of t) {
          if (b.avg !== null) {
            expect(b.avg).toBeGreaterThanOrEqual(1 - 1e-9)
            expect(b.avg).toBeLessThanOrEqual(5 + 1e-9)
          }
        }
      }),
    )
  })
})

describe('checkInStreak', () => {
  it('counts consecutive days and forgives a not yet logged today', () => {
    const e = (n: number): WellnessEntry => ({ date: day(n), energy: 3 })
    expect(checkInStreak([e(0), e(-1), e(-2), e(-4)], TODAY)).toBe(3)
    expect(checkInStreak([e(-1), e(-2)], TODAY)).toBe(2)
    expect(checkInStreak([e(-2)], TODAY)).toBe(0)
    expect(checkInStreak([], TODAY)).toBe(0)
    expect(checkInStreak([{ date: day(0) }], TODAY)).toBe(0)
  })
})

describe('insights', () => {
  const build = (n: number, f: (i: number) => Omit<WellnessEntry, 'date'>): WellnessEntry[] =>
    Array.from({ length: n }, (_, i) => ({ date: day(-i), ...f(i) }))

  it('reports a movement pattern when both sides have enough days', () => {
    const entries = build(10, (i) => (i % 2 === 0 ? { exerciseMin: 40, energy: 4 } : { exerciseMin: 0, energy: 2 }))
    const out = insights(entries, TODAY)
    expect(out.map((i) => i.id)).toContain('move-energy')
    expect(out.find((i) => i.id === 'move-energy')!.text).toMatch(/more energy on days you moved for 30\+ minutes/)
  })
  it('stays silent when the difference is small or a side is below the minimum', () => {
    expect(insights(build(10, (i) => ({ exerciseMin: i % 2 ? 0 : 40, energy: 3 })), TODAY)).toEqual([])
    const few = build(MIN_INSIGHT_DAYS * 2 - 1, (i) => (i < MIN_INSIGHT_DAYS - 1 ? { exerciseMin: 40, energy: 5 } : { exerciseMin: 0, energy: 1 }))
    expect(insights(few, TODAY)).toEqual([])
  })
  it('ignores entries older than the window', () => {
    const old = Array.from({ length: 10 }, (_, i) => ({ date: day(-INSIGHT_WINDOW_DAYS - i), exerciseMin: i % 2 ? 0 : 40, energy: i % 2 ? 1 : 5 }))
    expect(insights(old, TODAY)).toEqual([])
  })
  it('never produces an insight below the minimum sample, and never uses diagnostic words', () => {
    fc.assert(
      fc.property(entriesArb, (entries) => {
        const map = new Map(entries.map((e) => [e.date, e]))
        const recent = windowDays(TODAY, INSIGHT_WINDOW_DAYS).filter((d) => map.has(d))
        const out = insights(entries, TODAY)
        if (recent.length < 2 * MIN_INSIGHT_DAYS) expect(out).toEqual([])
        for (const i of out) expect(i.text).not.toMatch(DIAGNOSTIC_WORDS)
      }),
    )
  })
})

describe('recommendations', () => {
  const none = weeklySummary([], TODAY)
  it('asks for a first check-in when nothing is logged and always returns something', () => {
    const r = recommendations({ hub: 'pcos', weekly: none, waterAvgMl: null, waterGoalMl: 2200 })
    expect(r.map((x) => x.id)).toEqual(['start'])
  })
  it('suggests water and a gentle walk from goal based rules', () => {
    const entries: WellnessEntry[] = [0, 1, 2, 3].map((n) => ({ date: day(-n), exerciseMin: 5, steps: 2000 }))
    const r = recommendations({ hub: 'liver', weekly: weeklySummary(entries, TODAY), waterAvgMl: 800, waterGoalMl: 2200 })
    expect(r.map((x) => x.id)).toEqual(expect.arrayContaining(['water', 'walk', 'steps']))
  })
  it('never uses diagnostic or medicine wording', () => {
    fc.assert(
      fc.property(entriesArb, fc.constantFrom('pcos' as const, 'liver' as const), fc.option(fc.integer({ min: 0, max: 5000 }), { nil: null }), (entries, hub, water) => {
        const r = recommendations({ hub, weekly: weeklySummary(entries, TODAY), waterAvgMl: water, waterGoalMl: 2200 })
        expect(r.length).toBeGreaterThan(0)
        for (const x of r) expect(x.text).not.toMatch(DIAGNOSTIC_WORDS)
      }),
    )
  })
})

describe('education', () => {
  it('has cards for both hubs that point to a doctor and avoid claims', () => {
    for (const hub of ['pcos', 'liver'] as const) {
      expect(EDUCATION[hub].length).toBeGreaterThanOrEqual(4)
      for (const c of EDUCATION[hub]) expect(c.body).not.toMatch(/\b(cure[sd]?|curing|prescri\w+|dosage?)\b/i)
      expect(EDUCATION[hub].some((c) => /doctor/i.test(c.body))).toBe(true)
    }
  })
})

describe('labs', () => {
  const lab = (id: string, test: string, date: string, value: number, unit = 'U/L'): LabEntry => ({ id, test, date, value, unit })
  it('groups per test with latest value and change against the previous', () => {
    const g = groupLabs([lab('a', 'ast', '2025-01-01', 30), lab('b', 'alt', '2025-02-01', 40), lab('c', 'alt', '2025-01-01', 50), lab('d', 'alt', '2025-03-01', 35), lab('e', 'nope', '2025-03-01', 1)])
    expect(g.map((x) => x.test.id)).toEqual(['alt', 'ast'])
    const alt = g[0]
    expect(alt.entries.map((e) => e.id)).toEqual(['c', 'b', 'd'])
    expect(alt.latest.value).toBe(35)
    expect(alt.previous?.value).toBe(40)
    expect(alt.change).toBe(-5)
    expect(g[1].change).toBeNull()
  })
  it('gives no change when the unit differs', () => {
    const g = groupLabs([lab('a', 'alt', '2025-01-01', 40, 'U/L'), lab('b', 'alt', '2025-02-01', 0.7, 'ukat/L')])
    expect(g[0].change).toBeNull()
  })
  it('shows a typical range only for the matching unit, worded as a reference', () => {
    expect(typicalRange('alt', 'U/L')).toMatch(/^Typical lab range: 7 to 56 U\/L\..*ask your doctor/)
    expect(typicalRange('alt', 'mg/dL')).toBeNull()
    expect(typicalRange('fibroscan_kpa', 'kPa')).toBeNull()
    expect(typicalRange('hba1c', '%')).toMatch(/under 5.7/)
    for (const t of LAB_TESTS) expect(typicalRange(t.id, t.unit) ?? '').not.toMatch(DIAGNOSTIC_WORDS)
  })
})

describe('weight and appointments', () => {
  it('summarises weight from the earliest entry', () => {
    expect(weightSummary([])).toBeNull()
    const s = weightSummary([
      { id: 'b', date: '2025-02-01', kg: 60 },
      { id: 'a', date: '2025-01-01', kg: 62 },
    ])!
    expect(s.latest.kg).toBe(60)
    expect(s.change).toBe(-2)
    expect(s.points[0].id).toBe('a')
  })
  it('splits appointments into upcoming and past and filters by hub', () => {
    const a = (id: string, date: string, extra: Partial<AppointmentEntry> = {}): AppointmentEntry => ({ id, date, doctor: 'Dr', ...extra })
    const list = [a('1', day(5)), a('2', day(1), { time: '10:00' }), a('3', day(-2)), a('4', day(3), { done: true }), a('5', day(0), { hub: 'liver' }), a('6', day(2), { hub: 'pcos' })]
    const { upcoming, past } = splitAppointments(list, TODAY)
    expect(upcoming.map((x) => x.id)).toEqual(['5', '2', '6', '1'])
    expect(past.map((x) => x.id)).toEqual(['4', '3'])
    expect(forHub(list, 'liver').map((x) => x.id)).not.toContain('6')
    expect(forHub(list, 'pcos').map((x) => x.id)).not.toContain('5')
  })
})
