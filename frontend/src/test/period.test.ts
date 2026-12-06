import fc from 'fast-check'
import { addDays, parseISO, toISO } from '../lib/dates'
import {
  analyse,
  buildCalendar,
  compareMonths,
  completedCycles,
  effectiveLengths,
  insights,
  irregularity,
  mergeSymptomSelection,
  normalizePeriods,
  predict,
  predictedCycleAt,
  primaryKind,
  withProfilePeriod,
  type CycleLogEntry,
  type PeriodData,
  type PredictionSettings,
} from '../lib/period'

const iso = (base: string, n: number) => toISO(addDays(parseISO(base), n))
/** Period starts `gaps` days apart beginning at `first`. */
function starts(first: string, gaps: number[]): PeriodData[] {
  const out: PeriodData[] = [{ start: first }]
  let at = first
  for (const g of gaps) {
    at = iso(at, g)
    out.push({ start: at })
  }
  return out
}
const SETTINGS: PredictionSettings = { profileCycleLength: 28, profilePeriodLength: 5, useLoggedAverage: true }
const TODAY = '2025-06-20'

describe('completedCycles / analyse', () => {
  it('measures gaps between starts and skips gaps that look like a missed log', () => {
    const ps = starts('2025-01-01', [28, 30, 90, 27])
    expect(completedCycles(ps).map((c) => c.length)).toEqual([28, 30, 27])
  })
  it('averages cycle and period lengths from history', () => {
    const ps: PeriodData[] = [
      { start: '2025-01-01', end: '2025-01-05' },
      { start: '2025-01-29', end: '2025-02-02' },
      { start: '2025-02-28', end: '2025-03-04' },
    ]
    const a = analyse(ps, [], TODAY)
    expect(a.cycles.map((c) => c.length)).toEqual([28, 30])
    expect(a.avgCycle).toBe(29)
    expect(a.avgPeriod).toBe(5)
    expect(a.minCycle).toBe(28)
    expect(a.maxCycle).toBe(30)
    expect(a.previousPeriods[0].start).toBe('2025-02-28')
  })
  it('has no averages without history', () => {
    const a = analyse([{ start: '2025-01-01' }], [], TODAY)
    expect(a.avgCycle).toBeNull()
    expect(a.avgPeriod).toBeNull()
    expect(a.cycles).toEqual([])
  })
  it('drops malformed and inverted entries and merges duplicates', () => {
    const n = normalizePeriods([
      { start: 'x' },
      { start: '2025-02-01', end: '2025-01-30' },
      { start: '2025-01-01' },
      { start: '2025-01-01', end: '2025-01-04' },
    ])
    expect(n).toEqual([{ start: '2025-01-01', end: '2025-01-04' }, { start: '2025-02-01' }])
  })
  it('adds the profile period only when it is not already logged', () => {
    expect(withProfilePeriod([{ start: '2025-02-01' }], '2025-01-01', '2025-01-04').map((p) => p.start)).toEqual(['2025-01-01', '2025-02-01'])
    expect(withProfilePeriod([{ start: '2025-01-01' }], '2025-01-01')).toHaveLength(1)
  })
  it('counts days per month and compares consecutive months', () => {
    const ps: PeriodData[] = [
      { start: '2025-04-28', end: '2025-05-02' },
      { start: '2025-05-27', end: '2025-05-30' },
      { start: '2025-06-25', end: '2025-06-29' },
    ]
    const logs: CycleLogEntry[] = [
      { date: '2025-06-01', flow: 'none', symptoms: ['cramps'] },
      { date: '2025-05-29', flow: 'light', symptoms: [] },
      { date: '2025-05-10', flow: 'none', symptoms: [] },
    ]
    const a = analyse(ps, logs, '2025-06-30')
    const may = a.months.find((m) => m.month === '2025-05')!
    expect(may.periodDays).toBe(2 + 4)
    expect(may.loggedDays).toBe(2)
    expect(may.symptomDays).toBe(1)
    const cmp = compareMonths(a.months)!
    expect(cmp.current.month).toBe('2025-06')
    expect(cmp.previous.month).toBe('2025-05')
    expect(compareMonths([{ month: '2025-01', periodDays: 1, loggedDays: 0, symptomDays: 0, cycleLength: null }, { month: '2025-03', periodDays: 1, loggedDays: 0, symptomDays: 0, cycleLength: null }])).toBeNull()
  })
})

describe('irregularity', () => {
  it('is steady for similar cycles inside 21 to 35 days', () => {
    expect(irregularity([28, 29, 30]).irregular).toBe(false)
  })
  it('flags variation over 7 days', () => {
    const r = irregularity([24, 33])
    expect(r.variation).toBe(9)
    expect(r.irregular).toBe(true)
  })
  it('does not flag exactly 7 days of variation', () => {
    expect(irregularity([24, 31]).irregular).toBe(false)
  })
  it('flags a cycle outside 21 to 35 even with no variation', () => {
    expect(irregularity([38, 38]).irregular).toBe(true)
    expect(irregularity([20]).irregular).toBe(true)
    expect(irregularity([21, 28]).irregular).toBe(false)
  })
  it('marks only a large pattern for the doctor note', () => {
    expect(irregularity([24, 33]).large).toBe(false)
    expect(irregularity([22, 40]).large).toBe(true)
    expect(irregularity([40, 41]).large).toBe(true)
  })
  it('flag rule holds for any lengths', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 15, max: 60 }), { maxLength: 12 }), (ls) => {
        const r = irregularity(ls)
        const expected = (ls.length >= 2 && Math.max(...ls) - Math.min(...ls) > 7) || ls.some((l) => l < 21 || l > 35)
        return r.irregular === expected && r.variation >= 0 && (r.reasons.length > 0) === expected
      }),
    )
  })
})

describe('predict', () => {
  it('returns null without a period and ignores future starts', () => {
    expect(predict([], SETTINGS, TODAY)).toBeNull()
    expect(predict([{ start: '2025-07-01' }], SETTINGS, TODAY)).toBeNull()
  })
  it('uses the profile length with one period and the rounded logged average from two', () => {
    expect(predict([{ start: '2025-06-10' }], SETTINGS, TODAY)!.cycleLength).toBe(28)
    const p = predict(starts('2025-04-01', [29, 30]), SETTINGS, TODAY)!
    expect(p.cycleLength).toBe(30) // (29 + 30) / 2 = 29.5 rounds to 30
    expect(p.usingLoggedAverage).toBe(true)
    expect(p.lastStart).toBe('2025-05-30')
  })
  it('keeps the profile length when the switch is off', () => {
    const p = predict(starts('2025-04-01', [24, 24]), { ...SETTINGS, useLoggedAverage: false }, TODAY)!
    expect(p.cycleLength).toBe(28)
    expect(p.usingLoggedAverage).toBe(false)
  })
  it('estimates the next period, ovulation, fertile window and PMS from the last start', () => {
    const p = predict([{ start: '2025-06-10' }], SETTINGS, TODAY)!
    expect(p.cycleDay).toBe(11)
    expect(p.nextPeriod.start).toBe('2025-07-08')
    expect(p.daysToNextPeriod).toBe(18)
    const cur = p.cycles[p.currentIndex]
    expect(cur.ovulation).toBe('2025-06-23') // day 14 of 28
    expect(cur.fertileStart).toBe('2025-06-18')
    expect(cur.fertileEnd).toBe('2025-06-24')
    expect(cur.pmsStart).toBe('2025-07-03')
    expect(cur.pmsEnd).toBe('2025-07-07')
  })
  it('rolls forward when the period is late rather than predicting the past', () => {
    const p = predict([{ start: '2025-04-01' }], SETTINGS, TODAY)!
    expect(p.nextPeriod.start > TODAY).toBe(true)
    expect(p.daysToNextPeriod).toBeGreaterThan(0)
    expect(p.daysToNextPeriod).toBeLessThanOrEqual(p.cycleLength)
  })
  it('clamps the average to 15..60', () => {
    expect(effectiveLengths([{ start: '2025-01-01' }], { ...SETTINGS, profileCycleLength: 200 }).cycleLength).toBe(60)
    expect(effectiveLengths([{ start: '2025-01-01' }], { ...SETTINGS, profileCycleLength: 3 }).cycleLength).toBe(15)
  })

  const settingsArb = fc.record({
    profileCycleLength: fc.integer({ min: 15, max: 60 }),
    profilePeriodLength: fc.integer({ min: 1, max: 15 }),
    useLoggedAverage: fc.boolean(),
  })
  const histArb = fc.record({
    gaps: fc.array(fc.integer({ min: 15, max: 60 }), { minLength: 0, maxLength: 8 }),
    sinceLast: fc.integer({ min: 0, max: 200 }),
  })
  it('properties: dates follow the last start and the fertile window contains ovulation', () => {
    fc.assert(
      fc.property(settingsArb, histArb, (s, h) => {
        const ps = starts('2024-01-01', h.gaps)
        const last = ps[ps.length - 1].start
        const today = iso(last, h.sinceLast)
        const p = predict(ps, s, today)!
        if (p.lastStart !== last) return false
        if (!(p.nextPeriod.start > last && p.nextPeriod.start > today)) return false
        if (p.daysToNextPeriod < 1 || p.daysToNextPeriod > p.cycleLength) return false
        if (p.cycleLength < 15 || p.cycleLength > 60) return false
        return p.cycles.every((c, i) => {
          const startOk = c.start === iso(last, i * p.cycleLength) && c.periodEnd >= c.start
          const fertile = c.fertileStart <= c.ovulation && c.ovulation <= c.fertileEnd
          const ovAfterPeriod = c.ovulation > c.periodEnd
          const pms = c.pmsEnd < iso(c.start, p.cycleLength) && c.pmsStart <= c.pmsEnd
          return startOk && fertile && ovAfterPeriod && pms
        })
      }),
      { numRuns: 200 },
    )
  })
  it('properties: the averaged cycle lies between the shortest and longest logged cycle', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 15, max: 60 }), { minLength: 1, maxLength: 10 }), (gaps) => {
        const a = analyse(starts('2024-01-01', gaps), [], '2030-01-01')
        return a.avgCycle !== null && a.avgCycle >= Math.min(...gaps) && a.avgCycle <= Math.max(...gaps) && a.minCycle === Math.min(...gaps) && a.maxCycle === Math.max(...gaps)
      }),
    )
  })
  it('properties: predictedCycleAt keeps ovulation inside the cycle', () => {
    fc.assert(
      fc.property(fc.integer({ min: 15, max: 60 }), fc.integer({ min: 1, max: 15 }), (len, per) => {
        const c = predictedCycleAt('2025-01-01', len, per)
        return c.ovulation <= iso('2025-01-01', len - 1) && c.fertileEnd <= iso('2025-01-01', len - 1)
      }),
    )
  })
})

describe('buildCalendar', () => {
  const ps: PeriodData[] = [{ start: '2025-06-10', end: '2025-06-14' }]
  const pred = predict(ps, SETTINGS, TODAY)!
  const logs: CycleLogEntry[] = [{ date: '2025-06-12', flow: 'heavy', symptoms: ['cramps'] }]
  const cal = buildCalendar(ps, logs, pred, TODAY)
  it('marks logged period days, estimates and symptom days with distinct kinds', () => {
    expect(cal.kinds('2025-06-11')).toEqual(['period'])
    expect(cal.kinds('2025-06-12')).toEqual(['period', 'symptom'])
    expect(cal.kinds('2025-07-08')).toContain('predictedPeriod')
    expect(cal.kinds('2025-06-23')).toContain('ovulation')
    expect(cal.kinds('2025-06-20')).toContain('fertile')
    expect(cal.kinds('2025-07-04')).toContain('pms')
    expect(cal.kinds('2025-06-17')).toEqual([])
  })
  it('picks one colour kind per day', () => {
    expect(primaryKind(['period', 'symptom'])).toBe('period')
    expect(primaryKind(['symptom'])).toBeNull()
    expect(primaryKind([])).toBeNull()
  })
  it('shows only logged data without a prediction', () => {
    const c = buildCalendar(ps, logs, null, TODAY)
    expect(c.kinds('2025-07-08')).toEqual([])
    expect(c.kinds('2025-06-10')).toEqual(['period'])
  })
  it('does not draw past estimates for cycles that are already over', () => {
    const late = predict([{ start: '2025-03-01' }], SETTINGS, TODAY)!
    const c = buildCalendar([{ start: '2025-03-01' }], [], late, TODAY)
    expect(c.kinds('2025-03-29')).toEqual([]) // predicted start of the cycle that was never logged
    expect(c.kinds(late.nextPeriod.start)).toContain('predictedPeriod')
  })
  it('treats an open period as lasting at most the expected length and never beyond today', () => {
    const c = buildCalendar([{ start: '2025-06-18' }], [], null, TODAY, 5)
    expect(c.kinds('2025-06-20')).toEqual(['period'])
    expect(c.kinds('2025-06-21')).toEqual([])
  })
})

describe('insights', () => {
  const ps = starts('2025-01-01', [28, 30, 29])
  const a = analyse(ps, [], TODAY)
  it('states the recent average from real cycles only', () => {
    expect(insights(a, [], TODAY)).toContain('Your last 3 cycles averaged 29 days.')
  })
  it('says nothing invented without history', () => {
    expect(insights(analyse([], [], TODAY), [], TODAY)).toEqual([])
    expect(insights(analyse([{ start: '2025-01-01' }], [], TODAY), [], TODAY)).toEqual([])
  })
  it('adds a neutral note, and the doctor wording only for a large pattern', () => {
    const mild = insights(analyse(starts('2025-01-01', [24, 33]), [], TODAY), [], TODAY).join(' ')
    expect(mild).toContain('varied by 9 days')
    expect(mild).not.toMatch(/doctor/)
    const big = insights(analyse(starts('2025-01-01', [22, 42]), [], TODAY), [], TODAY).join(' ')
    expect(big).toMatch(/mentioning to a doctor/)
    expect(big).not.toMatch(/diagnos|disease|condition/i)
  })
  it('reports the most logged symptom once there are three log days', () => {
    const logs: CycleLogEntry[] = [
      { date: '2025-06-01', flow: 'none', symptoms: ['cramps', 'acne'] },
      { date: '2025-06-02', flow: 'none', symptoms: ['cramps'] },
      { date: '2025-06-03', flow: 'none', symptoms: [] },
    ]
    expect(insights(a, logs, TODAY)).toContain('Cramps was your most logged symptom (2 of 3 logged days).')
    expect(insights(a, logs.slice(0, 2), TODAY).join(' ')).not.toMatch(/most logged/)
  })
})

describe('mergeSymptomSelection', () => {
  it('keeps Health chip ids it does not own and replaces its own', () => {
    expect(mergeSymptomSelection(['energy', 'cramps', 'flow'], { flow: 'none', symptoms: ['acne'] })).toEqual(['acne', 'energy'])
    expect(mergeSymptomSelection(['energy'], { flow: 'light', symptoms: [] })).toEqual(['flow', 'energy'])
  })
  it('is empty for an empty log', () => {
    expect(mergeSymptomSelection([], { flow: 'none', symptoms: [] })).toEqual([])
  })
  it('never returns duplicates', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom('flow', 'cramps', 'energy', 'skin', 'acne')), fc.array(fc.constantFrom('cramps', 'acne', 'bloating')), (before, syms) => {
        const out = mergeSymptomSelection(before, { flow: 'medium', symptoms: syms })
        return new Set(out).size === out.length
      }),
    )
  })
})
