import fc from 'fast-check'
import { addDays, parseISO, toISO } from '../lib/dates'
import { toMealItem, confidenceLevel, confidencePct } from '../lib/foodScan'
import { MAX_EDGE, checkImageFile, fitWithin } from '../lib/imageResize'
import { MEAL_TYPES, mealFromDraft, targetsFor, type DatedMeal, type MealData, type MealItem } from '../lib/nutrition'
import { LATE_MEAL_FROM, MIN_INSIGHT_MEALS_DAYS, macroSplit, summarize, type InsightInput } from '../lib/nutritionInsights'
import { DIAGNOSTIC_WORDS } from '../lib/wellness'

const TODAY = '2025-06-30'
const day = (n: number) => toISO(addDays(parseISO(TODAY), n))

describe('fitWithin', () => {
  it('shrinks the long edge to 1280 and keeps the ratio', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1280, height: 960 })
    expect(fitWithin(3000, 4000)).toEqual({ width: 960, height: 1280 })
  })
  it('never upscales', () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 })
    expect(fitWithin(1280, 1280)).toEqual({ width: 1280, height: 1280 })
  })
  it('handles junk sizes', () => {
    expect(fitWithin(0, 100)).toEqual({ width: 1, height: 1 })
    expect(fitWithin(NaN, 100)).toEqual({ width: 1, height: 1 })
  })
  it('properties: within the limit, never larger, ratio kept to rounding', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 12000 }), fc.integer({ min: 1, max: 12000 }), fc.integer({ min: 64, max: 4000 }), (w, h, max) => {
        const o = fitWithin(w, h, max)
        const scale = Math.min(1, max / Math.max(w, h))
        expect(o.width).toBeGreaterThanOrEqual(1)
        expect(o.height).toBeGreaterThanOrEqual(1)
        expect(Math.max(o.width, o.height)).toBeLessThanOrEqual(Math.max(max, 1))
        expect(o.width).toBeLessThanOrEqual(w)
        expect(o.height).toBeLessThanOrEqual(h)
        expect(Math.abs(o.width - w * scale)).toBeLessThanOrEqual(1)
        expect(Math.abs(o.height - h * scale)).toBeLessThanOrEqual(1)
        if (Math.max(w, h) <= max) expect(o).toEqual({ width: w, height: h })
      }),
    )
  })
  it('default limit is 1280', () => {
    expect(MAX_EDGE).toBe(1280)
  })
})

describe('checkImageFile', () => {
  it('accepts jpeg, png and webp', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp']) expect(checkImageFile({ type, size: 1000 })).toBeNull()
  })
  it('rejects other types, empty and huge files', () => {
    expect(checkImageFile({ type: 'text/plain', size: 10 })).toMatch(/JPEG, PNG or WebP/)
    expect(checkImageFile({ type: 'image/gif', size: 10 })).not.toBeNull()
    expect(checkImageFile({ type: 'image/png', size: 0 })).not.toBeNull()
    expect(checkImageFile({ type: 'image/png', size: 31 * 1024 * 1024 })).toMatch(/too large/)
  })
})

describe('toMealItem', () => {
  it('clamps to the meal limits and rounds', () => {
    const it = toMealItem({ name: '  Roti  ', servingLabel: '2', grams: 80.4, kcal: 99999, protein: -3, carbs: 46.26, fat: 3, fiber: 5, confidence: 2 })
    expect(it).toMatchObject({ name: 'Roti', servings: 1, grams: 80, kcal: 5000, protein: 0, carbs: 46.3 })
  })
  it('leaves grams out when unknown', () => {
    expect(toMealItem({ name: 'Dal', servingLabel: '', grams: 0, kcal: 100, protein: 1, carbs: 1, fat: 1, fiber: 1, confidence: 0.5 })).not.toHaveProperty('grams')
  })
  it('confidence levels', () => {
    expect(confidenceLevel(0.9)).toBe('high')
    expect(confidenceLevel(0.6)).toBe('medium')
    expect(confidenceLevel(0.2)).toBe('low')
    expect(confidencePct(0.856)).toBe(86)
  })
})

// ---------- insights ----------
const item = (o: Partial<MealItem> = {}): MealItem => ({ name: 'Rice', servings: 1, kcal: 300, protein: 6, carbs: 60, fat: 2, fiber: 1, ...o })
const meal = (date: string, o: Partial<MealData> = {}, it: Partial<MealItem> = {}): DatedMeal => ({
  date,
  data: mealFromDraft({ mealType: 'lunch', source: 'manual', items: [item(it)], ...(o.time ? { time: o.time } : {}), ...(o.mealType ? { mealType: o.mealType } : {}) }),
})
const base = (meals: DatedMeal[], extra: Partial<InsightInput> = {}): InsightInput => ({
  meals,
  water: new Map(),
  waterGoalMl: 2000,
  targets: targetsFor(1800),
  today: TODAY,
  days: 7,
  ...extra,
})

describe('summarize', () => {
  it('has no averages and no notes with nothing logged', () => {
    const s = summarize(base([]))
    expect(s.loggedDays).toBe(0)
    expect(s.avg).toBeNull()
    expect(s.split).toBeNull()
    expect(s.insights).toEqual([])
    expect(s.weekday.every((d) => d.kcal === null)).toBe(true)
  })

  it('averages per logged day and compares with targets', () => {
    const s = summarize(base([meal(day(0)), meal(day(0), {}, { kcal: 100, carbs: 20 }), meal(day(-1))]))
    expect(s.loggedDays).toBe(2)
    expect(s.mealCount).toBe(3)
    expect(s.avg!.kcal).toBe(350) // (400 + 300) / 2
    expect(s.vsTarget!.kcal).toBeCloseTo(350 / 1800, 2)
    expect(s.timing.perDayAvg).toBe(1.5)
  })

  it('ignores meals outside the window and records without a date', () => {
    const s = summarize(base([meal(day(-7)), meal(day(1)), { date: null, data: meal(day(0)).data }]))
    expect(s.mealCount).toBe(0)
  })

  it('counts late meals and meals per type', () => {
    const s = summarize(base([meal(day(0), { time: '21:00' }), meal(day(-1), { time: '20:59' }), meal(day(-2), { mealType: 'dinner' })]))
    expect(s.timing.late).toBe(1)
    expect(s.timing.timed).toBe(2)
    expect(s.timing.perType.lunch).toBe(2)
    expect(s.timing.perType.dinner).toBe(1)
    expect(LATE_MEAL_FROM).toBe('21:00')
  })

  it('splits calories 4/4/9 and adds to 100', () => {
    expect(macroSplit({ kcal: 0, protein: 25, carbs: 50, fat: 11.11, fiber: 0 })).toEqual({ protein: 25, carbs: 50, fat: 25 })
    expect(macroSplit({ kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 })).toBeNull()
  })

  it('counts hydration days where the goal was met', () => {
    const water = new Map([[day(0), 2000], [day(-1), 2500], [day(-2), 500]])
    const h = summarize(base([meal(day(0))], { water })).hydration
    expect(h.daysWithWater).toBe(3)
    expect(h.daysGoalMet).toBe(2)
    expect(h.avgMl).toBe(1667)
    expect(h.series).toHaveLength(7)
  })

  it('gives no notes below the minimum number of logged days, with or without goals', () => {
    const meals = Array.from({ length: MIN_INSIGHT_MEALS_DAYS - 1 }, (_, i) => meal(day(-i)))
    expect(summarize(base(meals, { goals: ['PCOS care', 'Liver-friendly lifestyle'], conditions: ['PCOS'] })).insights).toEqual([])
  })

  it('notes low fibre and high carbs from enough days', () => {
    const meals = Array.from({ length: 5 }, (_, i) => meal(day(-i)))
    const ids = summarize(base(meals)).insights.map((i) => i.id)
    expect(ids).toContain('fiber-low')
    expect(ids).toContain('carb-heavy')
    expect(ids).not.toContain('tip-pcos')
  })

  it('adds PCOS and liver tips only when the profile has them', () => {
    const meals = Array.from({ length: 4 }, (_, i) => meal(day(-i)))
    expect(summarize(base(meals, { goals: ['PCOS care'] })).insights.map((i) => i.id)).toContain('tip-pcos')
    expect(summarize(base(meals, { conditions: ['Fatty liver'] })).insights.map((i) => i.id)).toContain('tip-liver')
    expect(summarize(base(meals, { conditions: ['Thyroid'] })).insights.map((i) => i.id)).not.toContain('tip-liver')
  })

  it('notes late meals only with enough timed meals', () => {
    const meals = Array.from({ length: 5 }, (_, i) => meal(day(-i), { time: '22:00' }))
    expect(summarize(base(meals)).insights.map((i) => i.id)).toContain('late-meals')
  })

  const mealArb = fc.record({
    offset: fc.integer({ min: -40, max: 2 }),
    type: fc.constantFrom(...MEAL_TYPES),
    kcal: fc.integer({ min: 0, max: 1500 }),
    protein: fc.integer({ min: 0, max: 100 }),
    carbs: fc.integer({ min: 0, max: 300 }),
    fat: fc.integer({ min: 0, max: 100 }),
    fiber: fc.integer({ min: 0, max: 60 }),
    time: fc.option(fc.constantFrom('07:30', '13:00', '20:59', '21:00', '23:30'), { nil: undefined }),
  })
  interface Row { offset: number; type: (typeof MEAL_TYPES)[number]; kcal: number; protein: number; carbs: number; fat: number; fiber: number; time: string | undefined }
  const toMeals = (rows: Row[]) =>
    rows.map((r) => meal(day(r.offset), { mealType: r.type, ...(r.time ? { time: r.time } : {}) }, { kcal: r.kcal, protein: r.protein, carbs: r.carbs, fat: r.fat, fiber: r.fiber }))

  it('property: averages stay between the smallest and largest logged day', () => {
    fc.assert(
      fc.property(fc.array(mealArb, { maxLength: 40 }), fc.constantFrom(7, 30), (rows, days) => {
        const meals = toMeals(rows)
        const s = summarize(base(meals, { days }))
        if (!s.avg) {
          expect(s.loggedDays).toBe(0)
          return
        }
        const inWin = new Set(s.days)
        const perDay = new Map<string, { kcal: number; protein: number; carbs: number; fat: number; fiber: number }>()
        for (const m of meals) {
          if (!m.date || !inWin.has(m.date)) continue
          const d = perDay.get(m.date) ?? { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 }
          for (const k of ['kcal', 'protein', 'carbs', 'fat', 'fiber'] as const) d[k] += m.data[k]
          perDay.set(m.date, d)
        }
        for (const k of ['kcal', 'protein', 'carbs', 'fat', 'fiber'] as const) {
          const v = [...perDay.values()].map((d) => d[k])
          expect(s.avg[k]).toBeGreaterThanOrEqual(Math.min(...v) - 0.11)
          expect(s.avg[k]).toBeLessThanOrEqual(Math.max(...v) + 0.11)
        }
        if (s.split) expect(s.split.protein + s.split.carbs + s.split.fat).toBe(100)
      }),
    )
  })

  it('property: notes need the minimum sample and never use diagnostic words', () => {
    fc.assert(
      fc.property(
        fc.array(mealArb, { maxLength: 60 }),
        fc.constantFrom(7, 30),
        fc.subarray(['PCOS care', 'Liver-friendly lifestyle', 'Better sleep'] as string[]),
        fc.subarray(['PCOS', 'Fatty liver', 'Thyroid'] as string[]),
        fc.array(fc.integer({ min: 0, max: 4000 }), { minLength: 30, maxLength: 30 }),
        (rows, days, goals, conditions, ml) => {
          const water = new Map(ml.map((v, i) => [day(-i), v] as const))
          const s = summarize(base(toMeals(rows), { days, goals, conditions, water }))
          if (s.loggedDays < MIN_INSIGHT_MEALS_DAYS) expect(s.insights).toEqual([])
          for (const i of s.insights) expect(i.text).not.toMatch(DIAGNOSTIC_WORDS)
        },
      ),
    )
  })

  it('every possible note is free of diagnostic words', () => {
    const meals = Array.from({ length: 6 }, (_, i) => meal(day(-i), { time: '22:00' }, { fiber: 0, protein: 1 }))
    const water = new Map(Array.from({ length: 7 }, (_, i) => [day(-i), 100] as const))
    const all = summarize(base(meals, { goals: ['PCOS care', 'Liver-friendly lifestyle'], conditions: ['PCOS', 'Fatty liver'], water })).insights
    expect(all.length).toBeGreaterThanOrEqual(6)
    for (const i of all) expect(i.text).not.toMatch(DIAGNOSTIC_WORDS)
  })
})
