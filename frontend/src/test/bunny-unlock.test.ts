import { act, cleanup, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BunnyRuntime } from '../components/bunny/BunnyRuntime'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, useAuth, type User } from '../lib/auth'
import { emitRecordSaved } from '../lib/bunny/activity'
import { MINUTE_MS } from '../lib/bunny/ambient'
import { BunnyBusProvider, createReactionBus, type ReactionBus } from '../lib/bunny/reactionBus'
import { RECORD_REFRESH_DEBOUNCE_MS, UNLOCK_LINE } from '../lib/bunny/useUnlockEngine'
import { ITEM_CATALOG, UNLOCKABLE_IDS, findItem } from '../lib/bunny/catalog'
import {
  countContextOf,
  countRange,
  countsFromProfile,
  dayCounts,
  evaluateUnlocks,
  foldRecords,
  goalMlOf,
  isValidDay,
  mergeUnlocked,
  nextActiveDay,
  unlockProgress,
  validCheckpoint,
  type ActivityCounts,
} from '../lib/bunny/unlock'
import type { RecordView } from '../lib/records'
import { cycleInfo } from '../lib/cycle'
import { addDays, parseISO, toISO } from '../lib/dates'

const ZERO: ActivityCounts = {
  onboardingCompleted: 0,
  activeDays: 0,
  waterGoalDays: 0,
  mealsLogged: 0,
  periodDaysLogged: 0,
}

let seq = 0
const rec = (date: string | null, data: Record<string, unknown> = {}): RecordView => ({
  id: `r${++seq}`,
  type: 'x',
  clientId: null,
  date,
  data,
  createdAt: '2024-01-01T00:00:00Z',
  updatedAt: '2024-01-01T00:00:00Z',
})

const ruleOf = (id: string) => findItem(id)!.unlock!

describe('Unlock_Engine rules (pure)', () => {
  describe('evaluateUnlocks', () => {
    it('unlocks the polka dot bow and party hat when onboarding is completed (8.4, 8.6)', () => {
      const { next, added } = evaluateUnlocks({ ...ZERO, onboardingCompleted: 1 }, [])
      expect(next).toEqual(['bow:polka dot bow', 'hat:party hat'])
      expect(added).toEqual(['bow:polka dot bow', 'hat:party hat'])
    })

    it('unlocks nothing when every count is below its threshold', () => {
      const below: ActivityCounts = {
        onboardingCompleted: 0,
        activeDays: 2,
        waterGoalDays: 0,
        mealsLogged: 9,
        periodDaysLogged: 0,
      }
      expect(evaluateUnlocks(below, [])).toEqual({ next: [], added: [] })
    })

    it('unlocks an item when its count reaches the threshold exactly', () => {
      const { added } = evaluateUnlocks({ ...ZERO, activeDays: 3, mealsLogged: 10 }, [])
      expect(added).toEqual(['outfit:raincoat', 'hat:chef hat'])
    })

    it('keeps a stored id after the counts drop to zero (8.8)', () => {
      const { next, added } = evaluateUnlocks(ZERO, ['hat:sun hat'])
      expect(next).toEqual(['hat:sun hat'])
      expect(added).toEqual([])
    })

    it('reports nothing added when every met rule is already stored', () => {
      const stored = ['bow:polka dot bow', 'hat:party hat']
      expect(evaluateUnlocks({ ...ZERO, onboardingCompleted: 1 }, stored)).toEqual({ next: stored, added: [] })
    })
  })

  describe('mergeUnlocked', () => {
    it('drops unknown, starter, non-string and duplicate stored entries and returns catalog order', () => {
      const stored = ['hat:sun hat', 'hat:tuxedo', 'outfit:hoodie', 42, null, 'hat:sun hat', 'outfit:raincoat']
      expect(mergeUnlocked(stored, ['outfit:raincoat', 'bogus'])).toEqual(['outfit:raincoat', 'hat:sun hat'])
    })

    it('treats a non-array stored value as empty', () => {
      expect(mergeUnlocked('hat:sun hat' as unknown as unknown[], [])).toEqual([])
    })
  })

  describe('nextActiveDay', () => {
    it('returns null when today is already counted (8.9)', () => {
      expect(nextActiveDay({ bunnyActiveDays: 4, bunnyLastActiveDay: '2024-05-02' }, '2024-05-02')).toBeNull()
    })

    it('counts a new day once', () => {
      expect(nextActiveDay({}, '2024-05-02')).toEqual({ bunnyActiveDays: 1, bunnyLastActiveDay: '2024-05-02' })
      expect(nextActiveDay({ bunnyActiveDays: 4, bunnyLastActiveDay: '2024-05-01' }, '2024-05-02')).toEqual({
        bunnyActiveDays: 5,
        bunnyLastActiveDay: '2024-05-02',
      })
    })
  })

  describe('day counting', () => {
    const today = '2024-03-20'
    const noCycle = countContextOf({ waterGoalMl: 2000 })

    it('counts a water goal day when the total reaches the goal exactly', () => {
      const f = foldRecords(
        [rec('2024-03-10', { ml: 1500 }), rec('2024-03-10', { ml: 500 }), rec('2024-03-11', { ml: 1999 })],
        [],
        [],
        today,
      )
      expect(dayCounts(f, '2024-03-10', noCycle).water).toBe(1)
      expect(dayCounts(f, '2024-03-11', noCycle).water).toBe(0)
      expect(countRange(f, null, today, noCycle).water).toBe(1)
    })

    it('ignores records with an invalid date or dated after today', () => {
      const f = foldRecords(
        [rec('2024-02-30', { ml: 5000 }), rec(null, { ml: 5000 }), rec('2024-03-21', { ml: 5000 })],
        [rec('2024-03-21'), rec('not-a-date'), rec('2024-03-19'), rec('2024-03-19')],
        [],
        today,
      )
      expect(countRange(f, null, today, noCycle)).toEqual({ water: 0, meals: 2, period: 0 })
    })

    it('counts a symptom on a menstrual day only when the user has cycle data', () => {
      const symptoms = [
        rec('2024-03-03', { selected: ['cramps'] }), // day 3 of the cycle: menstrual
        rec('2024-03-03', { selected: ['fatigue'] }), // same day counts once
        rec('2024-03-04', { selected: [] }), // nothing selected
        rec('2024-03-10', { selected: ['bloating'] }), // day 10: follicular
      ]
      const f = foldRecords([], [], symptoms, today)
      const withCycle = countContextOf({ lastPeriodStart: '2024-03-01', cycleLength: 28, periodLength: 5 })
      const withoutCycle = countContextOf({ cycleLength: 28, periodLength: 5 })

      expect(withCycle.cycle.hasData).toBe(true)
      expect(withoutCycle.cycle.hasData).toBe(false)
      expect(dayCounts(f, '2024-03-03', withCycle).period).toBe(1)
      expect(dayCounts(f, '2024-03-03', withoutCycle).period).toBe(0)
      expect(countRange(f, null, today, withCycle).period).toBe(1)
      expect(countRange(f, null, today, withoutCycle).period).toBe(0)
    })

    it('limits countRange to from <= day <= to', () => {
      const f = foldRecords([], [rec('2024-03-01'), rec('2024-03-05'), rec('2024-03-09')], [], today)
      expect(countRange(f, '2024-03-02', '2024-03-08', noCycle).meals).toBe(1)
      expect(countRange(f, '2024-03-05', '2024-03-05', noCycle).meals).toBe(1)
    })
  })

  describe('profile helpers', () => {
    it('uses the 2200 ml default when the water goal is missing or not positive', () => {
      expect(goalMlOf({})).toBe(2200)
      expect(goalMlOf({ waterGoalMl: 0 })).toBe(2200)
      expect(goalMlOf({ waterGoalMl: 1800 })).toBe(1800)
    })

    it('accepts a checkpoint only when it is a valid day before today', () => {
      const at = (bunnyCountedThrough?: string) => validCheckpoint({ goals: [], bunnyCountedThrough }, '2024-03-20')
      expect(at('2024-03-19')).toBe('2024-03-19')
      expect(at('2024-03-20')).toBeNull()
      expect(at('2024-02-30')).toBeNull()
      expect(at(undefined)).toBeNull()
    })

    it('reads stored counts from the profile, with onboarding as 0 or 1', () => {
      expect(countsFromProfile({})).toEqual(ZERO)
      expect(
        countsFromProfile({
          onboardingCompleted: true,
          bunnyActiveDays: 5,
          bunnyWaterGoalDays: 2,
          bunnyMealsLogged: 11,
          bunnyPeriodDaysLogged: 1,
        }),
      ).toEqual({ onboardingCompleted: 1, activeDays: 5, waterGoalDays: 2, mealsLogged: 11, periodDaysLogged: 1 })
    })

    it('isValidDay rejects impossible calendar dates', () => {
      expect(isValidDay('2024-02-29')).toBe(true)
      expect(isValidDay('2023-02-29')).toBe(false)
      expect(isValidDay('2024-3-01')).toBe(false)
      expect(isValidDay(20240301)).toBe(false)
    })
  })

  describe('unlockProgress (9.5)', () => {
    it('shows "3 of 7 days" for the sleep cap at 3 active days', () => {
      expect(unlockProgress(ruleOf('hat:sleep cap'), 3)).toEqual({ current: 3, threshold: 7, met: false, text: '3 of 7 days' })
    })

    it('uses the singular unit when the threshold is 1', () => {
      expect(unlockProgress({ metric: 'mealsLogged', threshold: 1 }, 1).text).toBe('1 of 1 meal')
      expect(unlockProgress(ruleOf('outfit:cozy pajamas'), 0).text).toBe('0 of 1 period day')
      expect(unlockProgress(ruleOf('accessory:water bottle'), 0).text).toBe('0 of 1 day')
    })

    it('caps current at the threshold once the rule is met', () => {
      expect(unlockProgress(ruleOf('hat:chef hat'), 14)).toEqual({ current: 10, threshold: 10, met: true, text: '10 of 10 meals' })
    })

    it('describes the onboarding rule as done or not done', () => {
      expect(unlockProgress(ruleOf('bow:polka dot bow'), 0).text).toBe('Not done yet')
      expect(unlockProgress(ruleOf('bow:polka dot bow'), 1)).toMatchObject({ met: true, text: 'Done' })
    })
  })
})

describe('Property 4: Unlock evaluation is a growing, idempotent union', () => {
  const METRICS = ['onboardingCompleted', 'activeDays', 'waterGoalDays', 'mealsLogged', 'periodDaysLogged'] as const
  const STARTER_IDS = ITEM_CATALOG.filter((i) => !i.unlock).map((i) => i.id)
  const UNLOCKABLE_SET = new Set<string>(UNLOCKABLE_IDS)

  const countsArb: fc.Arbitrary<ActivityCounts> = fc.record({
    onboardingCompleted: fc.constantFrom<0 | 1>(0, 1),
    activeDays: fc.integer({ min: 0, max: 200 }),
    waterGoalDays: fc.integer({ min: 0, max: 200 }),
    mealsLogged: fc.integer({ min: 0, max: 200 }),
    periodDaysLogged: fc.integer({ min: 0, max: 200 }),
  })

  /** Valid ids (possibly repeated) mixed with unknown strings, starter ids, numbers and null, in any order. */
  const storedArb: fc.Arbitrary<unknown[]> = fc.array(
    fc.oneof(
      { weight: 4, arbitrary: fc.constantFrom<unknown>(...UNLOCKABLE_IDS) },
      { weight: 1, arbitrary: fc.constantFrom<unknown>(...STARTER_IDS) },
      { weight: 1, arbitrary: fc.string({ maxLength: 20 }) },
      { weight: 1, arbitrary: fc.constantFrom<unknown>('hat:crown', 'hat:Sun hat', ' hat:sun hat', '') },
      { weight: 1, arbitrary: fc.oneof(fc.integer(), fc.double(), fc.constant(null), fc.constant(undefined)) },
    ),
    { maxLength: 40 },
  )

  const metRule = (counts: ActivityCounts) =>
    new Set(ITEM_CATALOG.filter((i) => i.unlock && counts[i.unlock.metric] >= i.unlock.threshold).map((i) => i.id))

  it('next is the catalog-ordered union of valid stored ids and met rules; added is next minus stored; idempotent', () => {
    // **Validates: Requirements 8.6, 8.8, 13.3**
    fc.assert(
      fc.property(countsArb, storedArb, (counts, stored) => {
        const { next, added } = evaluateUnlocks(counts, stored)
        const validStored = new Set(stored.filter((v): v is string => typeof v === 'string' && UNLOCKABLE_SET.has(v)))
        const met = metRule(counts)

        // Only UNLOCKABLE_IDS, no duplicates, catalog order, at most 100 entries (13.3).
        expect(next.every((id) => UNLOCKABLE_SET.has(id))).toBe(true)
        expect(new Set(next).size).toBe(next.length)
        expect(next).toEqual(UNLOCKABLE_IDS.filter((id) => next.includes(id)))
        expect(next.length).toBeLessThanOrEqual(100)

        // Exactly stored ∪ met: nothing valid is dropped (8.8), every met rule is present (8.6), nothing else.
        expect(next).toEqual(UNLOCKABLE_IDS.filter((id) => validStored.has(id) || met.has(id)))

        // added = next \ valid stored, in catalog order.
        expect(added).toEqual(next.filter((id) => !validStored.has(id)))

        // Re-evaluating with next as the stored list changes nothing.
        expect(evaluateUnlocks(counts, next)).toEqual({ next, added: [] })
      }),
      { numRuns: 200 },
    )
  })

  it('increasing any count never removes an id from next', () => {
    // **Validates: Requirements 8.6, 8.8**
    fc.assert(
      fc.property(
        countsArb,
        storedArb,
        fc.constantFrom(...METRICS),
        fc.integer({ min: 1, max: 200 }),
        (counts, stored, metric, delta) => {
          const raised: ActivityCounts =
            metric === 'onboardingCompleted'
              ? { ...counts, onboardingCompleted: 1 }
              : { ...counts, [metric]: counts[metric] + delta }
          const before = evaluateUnlocks(counts, stored).next
          const after = evaluateUnlocks(raised, stored).next
          expect(before.every((id) => after.includes(id))).toBe(true)
        },
      ),
      { numRuns: 200 },
    )
  })
})

describe('Property 5: Checkpointed counting equals full recount', () => {
  // Window spans a leap day and a month end so c+1 crosses calendar boundaries.
  const BASE = parseISO('2024-02-10')
  const WINDOW = 50
  const dayAt = (n: number) => toISO(addDays(BASE, n))
  const nextDay = (iso: string) => toISO(addDays(parseISO(iso), 1))

  /** Mostly real dates in or just past the window, plus null and malformed or impossible dates. */
  const dateArb: fc.Arbitrary<string | null> = fc.oneof(
    { weight: 12, arbitrary: fc.integer({ min: -5, max: WINDOW + 5 }).map(dayAt) },
    { weight: 1, arbitrary: fc.constant(null) },
    { weight: 1, arbitrary: fc.constantFrom('2024-02-30', '2023-02-29', '2024-3-01', 'not-a-date', '') },
  )

  const waterArb = fc.array(
    fc.tuple(dateArb, fc.integer({ min: 0, max: 1500 })).map(([d, ml]) => rec(d, { ml })),
    { maxLength: 60 },
  )
  const mealArb = fc.array(dateArb.map((d) => rec(d)), { maxLength: 40 })
  const symptomArb = fc.array(
    fc
      .tuple(dateArb, fc.subarray(['cramps', 'fatigue', 'bloating', 'headache']))
      .map(([d, selected]) => rec(d, { selected })),
    { maxLength: 40 },
  )

  const profileArb = fc.record({
    waterGoalMl: fc.option(fc.integer({ min: 0, max: 3000 }), { nil: undefined }),
    lastPeriodStart: fc.option(fc.integer({ min: -40, max: WINDOW }).map(dayAt), { nil: undefined }),
    cycleLength: fc.integer({ min: 21, max: 40 }),
    periodLength: fc.integer({ min: 2, max: 8 }),
  })

  // today inside the window; checkpoint c is 1..60 days before today (may fall before every record).
  const todayAndCheckpointArb = fc
    .tuple(fc.integer({ min: 1, max: WINDOW }), fc.integer({ min: 1, max: 60 }))
    .map(([t, back]) => ({ today: dayAt(t), c: toISO(addDays(BASE, t - back)) }))

  const add = (a: { water: number; meals: number; period: number }, b: { water: number; meals: number; period: number }) => ({
    water: a.water + b.water,
    meals: a.meals + b.meals,
    period: a.period + b.period,
  })

  /** Recount straight from the Water_Goal_Days, Meals_Logged and Period_Days_Logged definitions. */
  function recount(
    water: RecordView[],
    meals: RecordView[],
    symptoms: RecordView[],
    today: string,
    ctx: ReturnType<typeof countContextOf>,
  ) {
    const ok = (d: string | null): d is string => isValidDay(d) && d <= today
    const ml = new Map<string, number>()
    for (const r of water) if (ok(r.date)) ml.set(r.date, (ml.get(r.date) ?? 0) + (r.data.ml as number))
    const periodDays = new Set(
      symptoms
        .filter((r) => ok(r.date) && (r.data.selected as string[]).length > 0)
        .map((r) => r.date as string)
        .filter((d) => ctx.cycle.hasData && cycleInfo(ctx.cycle.input, parseISO(d)).phase === 'menstrual'),
    )
    return {
      water: [...ml.values()].filter((v) => v >= ctx.goalMl).length,
      meals: meals.filter((r) => ok(r.date)).length,
      period: periodDays.size,
    }
  }

  it('checkpoint counts plus the range after the checkpoint equal a full recount up to today', () => {
    // **Validates: Requirements 8.4**
    fc.assert(
      fc.property(waterArb, mealArb, symptomArb, profileArb, todayAndCheckpointArb, (water, meals, symptoms, p, { today, c }) => {
        const ctx = countContextOf(p)
        expect(validCheckpoint({ goals: [], bunnyCountedThrough: c }, today)).toBe(c)
        const after = nextDay(c)

        const full = countRange(foldRecords(water, meals, symptoms, today), null, today, ctx)
        expect(full).toEqual(recount(water, meals, symptoms, today, ctx))

        // Splitting one fold at the checkpoint loses or double-counts nothing.
        const all = foldRecords(water, meals, symptoms, today)
        expect(add(countRange(all, null, c, ctx), countRange(all, after, today, ctx))).toEqual(full)

        // Session flow: the checkpoint counts were frozen from records up to c; this session fetches only dates > c.
        const stored = countRange(foldRecords(water, meals, symptoms, c), null, c, ctx)
        const since = (rs: RecordView[]) => rs.filter((r) => r.date !== null && r.date > c)
        const fresh = foldRecords(since(water), since(meals), since(symptoms), today)
        expect(add(stored, countRange(fresh, after, today, ctx))).toEqual(full)
      }),
      { numRuns: 200 },
    )
  })
})

describe('Property 6: Active days count distinct opening days', () => {
  type ActiveDayProfile = { bunnyActiveDays?: number; bunnyLastActiveDay?: string }

  // Start anywhere in a ~3 year window so sequences cross month ends, leap days and DST changes.
  const BASE = parseISO('2023-01-01')
  const startArb = fc.integer({ min: 0, max: 1100 })
  /** Gap to the next opening: mostly 0 (another open on the same day) or a small step forward. */
  const gapArb = fc.oneof({ weight: 3, arbitrary: fc.constant(0) }, { weight: 2, arbitrary: fc.integer({ min: 1, max: 40 }) })

  /** Non-decreasing local opening dates as YYYY-MM-DD, with repeated same-day opens. */
  const opensArb: fc.Arbitrary<string[]> = fc
    .tuple(startArb, fc.array(gapArb, { minLength: 1, maxLength: 60 }))
    .map(([start, gaps]) => {
      let offset = start
      return gaps.map((g, i) => {
        if (i > 0) offset += g
        return toISO(addDays(BASE, offset))
      })
    })

  /** Applies nextActiveDay for each opening, merging every non-null patch; checks a repeat open changes nothing. */
  function openAll(start: ActiveDayProfile, opens: string[]): ActiveDayProfile {
    let profile = { ...start }
    for (const day of opens) {
      const patch = nextActiveDay(profile, day)
      if (patch) profile = { ...profile, ...patch }
      // Opening again on the day just counted returns null, so the profile cannot change.
      const before = { ...profile }
      expect(nextActiveDay(profile, day)).toBeNull()
      expect(profile).toEqual(before)
    }
    return profile
  }

  it('from an empty profile, bunnyActiveDays equals the distinct opening days and the last day is stored', () => {
    // **Validates: Requirements 8.9**
    fc.assert(
      fc.property(opensArb, (opens) => {
        const final = openAll({}, opens)
        expect(final.bunnyActiveDays).toBe(new Set(opens).size)
        expect(final.bunnyLastActiveDay).toBe(opens[opens.length - 1])
      }),
      { numRuns: 200 },
    )
  })

  it('from an existing count, adds exactly the new distinct days, capped at 100000', () => {
    // **Validates: Requirements 8.9**
    const countArb = fc.oneof(fc.integer({ min: 0, max: 500 }), fc.integer({ min: 99_950, max: 100_000 }))
    fc.assert(
      fc.property(opensArb, countArb, fc.integer({ min: 0, max: 30 }), fc.boolean(), (opens, count, back, sameDay) => {
        // The stored last day is either the first opening day (already counted) or a day before it.
        const first = parseISO(opens[0])
        const last = sameDay ? opens[0] : toISO(addDays(first, -(back + 1)))
        const final = openAll({ bunnyActiveDays: count, bunnyLastActiveDay: last }, opens)

        const fresh = new Set(opens.filter((d) => d !== last)).size
        expect(final.bunnyActiveDays).toBe(Math.min(100_000, count + fresh))
        expect(final.bunnyLastActiveDay).toBe(opens[opens.length - 1])
      }),
      { numRuns: 200 },
    )
  })
})

describe('Property 7: Unlock progress is bounded and consistent', () => {
  type Rule = NonNullable<(typeof ITEM_CATALOG)[number]['unlock']>
  const METRICS = ['onboardingCompleted', 'activeDays', 'waterGoalDays', 'mealsLogged', 'periodDaysLogged'] as const
  const UNITS: Record<Exclude<(typeof METRICS)[number], 'onboardingCompleted'>, [string, string]> = {
    activeDays: ['day', 'days'],
    waterGoalDays: ['day', 'days'],
    mealsLogged: ['meal', 'meals'],
    periodDaysLogged: ['period day', 'period days'],
  }

  const CATALOG_RULES: Rule[] = ITEM_CATALOG.flatMap((i) => (i.unlock ? [i.unlock] : []))
  const ruleArb: fc.Arbitrary<Rule> = fc.oneof(
    fc.constantFrom(...CATALOG_RULES),
    fc.record({ metric: fc.constantFrom(...METRICS), threshold: fc.integer({ min: 1, max: 200 }) }),
  )
  /** Ordered counts: whole numbers (including negatives), fractions and ±Infinity. NaN is added separately. */
  const orderedCountArb: fc.Arbitrary<number> = fc.oneof(
    { weight: 6, arbitrary: fc.integer({ min: -50, max: 500 }) },
    { weight: 2, arbitrary: fc.double({ min: -50, max: 500, noNaN: true }) },
    { weight: 1, arbitrary: fc.constantFrom(Infinity, -Infinity) },
  )
  const countArb = fc.oneof({ weight: 9, arbitrary: orderedCountArb }, { weight: 1, arbitrary: fc.constant(NaN) })

  it('covers every catalog rule', () => {
    expect(CATALOG_RULES.length).toBe(16)
  })

  it('current is a whole number in [0, threshold]; met ⇔ count ≥ threshold; met ⇒ current = threshold; text matches', () => {
    // **Validates: Requirements 9.5**
    fc.assert(
      fc.property(ruleArb, countArb, (rule, count) => {
        const p = unlockProgress(rule, count)
        expect(p.threshold).toBe(rule.threshold)
        expect(Number.isInteger(p.current)).toBe(true)
        expect(p.current).toBeGreaterThanOrEqual(0)
        expect(p.current).toBeLessThanOrEqual(rule.threshold)
        expect(p.met).toBe(count >= rule.threshold)
        if (p.met) expect(p.current).toBe(rule.threshold)
        // Whole-number counts ≥ 0 give current = min(count, threshold).
        if (Number.isInteger(count) && count >= 0) expect(p.current).toBe(Math.min(count, rule.threshold) + 0) // + 0 turns a generated -0 into +0 (toBe uses Object.is)

        if (rule.metric === 'onboardingCompleted') {
          expect(p.text).toBe(p.met ? 'Done' : 'Not done yet')
        } else {
          const [one, many] = UNITS[rule.metric]
          expect(p.text).toBe(`${p.current} of ${rule.threshold} ${rule.threshold === 1 ? one : many}`)
        }
      }),
      { numRuns: 300 },
    )
  })

  it('current never decreases as the count grows', () => {
    // **Validates: Requirements 9.5**
    fc.assert(
      fc.property(ruleArb, orderedCountArb, orderedCountArb, (rule, a, b) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a]
        expect(unlockProgress(rule, lo).current).toBeLessThanOrEqual(unlockProgress(rule, hi).current)
      }),
      { numRuns: 300 },
    )
  })
})

describe('Unlock_Engine integration (8.3)', () => {
  // 10:00 local on 2025-03-12, away from Late_Night and day rollover.
  const NOW = new Date(2025, 2, 12, 10, 0, 0)
  const TODAY = '2025-03-12'
  const YESTERDAY = '2025-03-11'
  const ONBOARDING_IDS = ['bow:polka dot bow', 'hat:party hat']

  interface Call {
    method: string
    url: string
    body?: Record<string, unknown>
  }

  /** Server-side state behind the fetch mock: one user and record lists by type. */
  interface Server {
    user: User
    records: Record<string, RecordView[]>
    /** When set, PATCH /api/me/profile answers with this status and leaves the profile untouched. */
    patchStatus: number | null
    calls: Call[]
  }

  let server: Server
  let recSeq = 0

  const record = (type: string, date: string, data: Record<string, unknown>): RecordView => ({
    id: `srv${++recSeq}`,
    type,
    clientId: null,
    date,
    data,
    createdAt: '2025-03-01T00:00:00Z',
    updatedAt: '2025-03-01T00:00:00Z',
  })

  /** Response-like object: only what `api()` reads (status, ok, text). */
  const respond = (status: number, body: unknown) =>
    ({ status, ok: status >= 200 && status < 300, text: async () => JSON.stringify(body) }) as unknown as Response

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const body = init?.body === undefined ? undefined : (JSON.parse(String(init.body)) as Record<string, unknown>)
    server.calls.push({ method, url, body })
    const u = new URL(url, 'http://localhost')

    if (method === 'GET' && u.pathname === '/api/me') return respond(200, server.user)
    if (method === 'PATCH' && u.pathname === '/api/me/profile') {
      if (server.patchStatus !== null) return respond(server.patchStatus, { error: 'Invalid profile' })
      const profile: Record<string, unknown> = { ...(server.user.profile ?? {}) }
      for (const [k, v] of Object.entries(body ?? {})) {
        if (v === null) delete profile[k]
        else profile[k] = v
      }
      server.user = { ...server.user, profile }
      return respond(200, server.user)
    }
    const m = /^\/api\/records\/([a-z]+)$/.exec(u.pathname)
    if (method === 'GET' && m) {
      const from = u.searchParams.get('from')
      const to = u.searchParams.get('to')
      const list = (server.records[m[1]] ?? []).filter(
        (r) => r.date !== null && (!from || r.date >= from) && (!to || r.date <= to),
      )
      return respond(200, list)
    }
    throw new Error(`unexpected request ${method} ${url}`)
  })

  const seen: { user: User | null } = { user: null }
  function UserProbe() {
    seen.user = useAuth().user
    return null
  }

  function startSession(profile: Record<string, unknown>) {
    server.user = { id: 'u1', email: 'a@b.c', name: 'Ana', profile }
    localStorage.setItem(TOKEN_KEY, 'test-token')
    localStorage.setItem(USER_KEY, JSON.stringify(server.user))
    const bus = createReactionBus()
    render(
      createElement(
        AuthProvider,
        null,
        createElement(
          ToastProvider,
          null,
          createElement(BunnyBusProvider, { bus }, createElement(BunnyRuntime), createElement(UserProbe)),
        ),
      ),
    )
    return bus
  }

  /** Advances fake time, then lets the engine's promise chain run to rest. */
  async function settle(ms = 0) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
      for (let i = 0; i < 200; i++) await Promise.resolve()
    })
  }

  const patches = () => server.calls.filter((c) => c.method === 'PATCH')
  const meGets = () => server.calls.filter((c) => c.method === 'GET' && c.url === '/api/me')
  const unlockToasts = () => screen.queryAllByText(/^New for Bloom:/)
  const excited = (bus: ReactionBus) => {
    const s = bus.getSnapshot()
    return s.state === 'excited' && s.line === UNLOCK_LINE
  }

  /** A profile whose onboarding unlocks, active day and checkpoint are already stored for TODAY. */
  const settledProfile = (extra: Record<string, unknown> = {}) => ({
    onboardingCompleted: true,
    bunnyUnlocked: ONBOARDING_IDS,
    bunnyActiveDays: 2,
    bunnyLastActiveDay: TODAY,
    bunnyCountedThrough: YESTERDAY,
    bunnyWaterGoalDays: 0,
    bunnyMealsLogged: 0,
    bunnyPeriodDaysLogged: 0,
    ...extra,
  })

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(NOW)
    vi.stubGlobal('fetch', fetchMock)
    server = { user: { id: 'u1', email: 'a@b.c', name: 'Ana', profile: {} }, records: {}, patchStatus: null, calls: [] }
    seen.user = null
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    fetchMock.mockClear()
  })

  it('(a) first run GETs /me, then PATCHes the onboarding unlocks with active-day and checkpoint keys once (8.4, 8.6, 8.7, 8.9)', async () => {
    const bus = startSession({ onboardingCompleted: true })
    await settle()

    // No checkpoint yet: each counted type is fetched once with no range.
    const recordGets = server.calls.filter((c) => c.url.startsWith('/api/records/')).map((c) => c.url)
    expect(recordGets.sort()).toEqual(['/api/records/meal', '/api/records/symptom', '/api/records/water'])

    expect(meGets()).toHaveLength(1)
    expect(patches()).toHaveLength(1)
    expect(server.calls.indexOf(meGets()[0])).toBeLessThan(server.calls.indexOf(patches()[0]))
    expect(patches()[0].body).toEqual({
      bunnyActiveDays: 1,
      bunnyLastActiveDay: TODAY,
      bunnyCountedThrough: YESTERDAY,
      bunnyWaterGoalDays: 0,
      bunnyMealsLogged: 0,
      bunnyPeriodDaysLogged: 0,
      bunnyUnlocked: ONBOARDING_IDS,
    })

    expect(unlockToasts()).toHaveLength(1)
    expect(screen.getByText('New for Bloom: Polka dot bow and Party hat! 🎀')).toBeInTheDocument()
    expect(excited(bus)).toBe(true)
    expect(seen.user?.profile?.bunnyUnlocked).toEqual(ONBOARDING_IDS)
  })

  it('(b) a water save that reaches the goal re-fetches today and PATCHes the water bottle within 2 s (8.5, 8.6, 8.7)', async () => {
    const bus = startSession(settledProfile())
    await settle()
    expect(patches()).toHaveLength(0)

    server.calls = []
    server.records.water = [record('water', TODAY, { ml: 1500 }), record('water', TODAY, { ml: 700 })]
    const savedAt = Date.now()
    act(() => emitRecordSaved('water'))
    await settle(RECORD_REFRESH_DEBOUNCE_MS)

    expect(Date.now() - savedAt).toBeLessThanOrEqual(2000)
    expect(server.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET /api/records/water?from=${TODAY}&to=${TODAY}`,
      'GET /api/me',
      'PATCH /api/me/profile',
    ])
    expect(patches()[0].body).toEqual({
      bunnyUnlocked: UNLOCKABLE_IDS.filter((id) => [...ONBOARDING_IDS, 'accessory:water bottle'].includes(id)),
    })
    expect(screen.getByText('New for Bloom: Water bottle! 🎀')).toBeInTheDocument()
    expect(excited(bus)).toBe(true)
  })

  it('(c) a PATCH rejected with 400 leaves bunnyUnlocked unchanged, and the next trigger retries (8.10)', async () => {
    server.patchStatus = 400
    const bus = startSession({ onboardingCompleted: true })
    await settle()

    expect(patches()).toHaveLength(1)
    expect(patches()[0].body?.bunnyUnlocked).toEqual(ONBOARDING_IDS)
    expect(seen.user?.profile?.bunnyUnlocked).toBeUndefined()
    expect(JSON.parse(localStorage.getItem(USER_KEY) ?? '{}').profile.bunnyUnlocked).toBeUndefined()
    expect(unlockToasts()).toHaveLength(0)
    expect(excited(bus)).toBe(false)

    server.patchStatus = null
    act(() => emitRecordSaved('meal'))
    await settle(RECORD_REFRESH_DEBOUNCE_MS)

    expect(patches()).toHaveLength(2)
    expect(patches()[1].body?.bunnyUnlocked).toEqual(ONBOARDING_IDS)
    expect(seen.user?.profile?.bunnyUnlocked).toEqual(ONBOARDING_IDS)
    expect(unlockToasts()).toHaveLength(1)
    expect(excited(bus)).toBe(true)
  })

  it('(d) a second evaluation with nothing new sends no PATCH', async () => {
    startSession({ onboardingCompleted: true })
    await settle()
    expect(patches()).toHaveLength(1)

    server.calls = []
    act(() => emitRecordSaved('meal'))
    await settle(RECORD_REFRESH_DEBOUNCE_MS)
    // Still only the first toast (it disappears after 4 s, so check before the 60 s tick).
    expect(unlockToasts()).toHaveLength(1)
    await settle(MINUTE_MS)

    expect(server.calls.map((c) => `${c.method} ${c.url}`)).toEqual([`GET /api/records/meal?from=${TODAY}&to=${TODAY}`])
  })

  it('(e) the session sync fetches records from the day after the checkpoint (8.4)', async () => {
    // One stored active day, so today's makes 2 and no Active_Days rule (raincoat at 3) is met.
    startSession(settledProfile({ bunnyActiveDays: 1, bunnyLastActiveDay: '2025-03-10', bunnyCountedThrough: '2025-03-08' }))
    // A goal day on or before the checkpoint is already in the stored counts; one after it is new.
    server.records.water = [record('water', '2025-03-05', { ml: 2500 }), record('water', '2025-03-10', { ml: 2200 })]
    await settle()

    const range = `?from=2025-03-09&to=${TODAY}`
    const recordGets = server.calls.filter((c) => c.url.startsWith('/api/records/')).map((c) => c.url)
    expect(recordGets.sort()).toEqual([
      `/api/records/meal${range}`,
      `/api/records/symptom${range}`,
      `/api/records/water${range}`,
    ])

    expect(patches()).toHaveLength(1)
    expect(patches()[0].body).toEqual({
      bunnyActiveDays: 2,
      bunnyLastActiveDay: TODAY,
      bunnyCountedThrough: YESTERDAY,
      bunnyWaterGoalDays: 1,
      bunnyMealsLogged: 0,
      bunnyPeriodDaysLogged: 0,
      bunnyUnlocked: UNLOCKABLE_IDS.filter((id) => [...ONBOARDING_IDS, 'accessory:water bottle'].includes(id)),
    })
  })
})
