import fc from 'fast-check'
import { FOODS, foodById } from '../data/foods'
import { addDays, parseISO, toISO } from '../lib/dates'
import { normalize, searchFoods } from '../lib/foodSearch'
import {
  LIMITS,
  daySeries,
  dailyTotals,
  frequentFoods,
  guessMealType,
  hydrationStreak,
  itemFromFood,
  mealFromDraft,
  parseMeal,
  scaleMacros,
  targetsFor,
  waterByDate,
  waterSeries,
  type MealData,
  type MealItem,
} from '../lib/nutrition'
import { parseProfile } from '../lib/profile'

const food = fc.constantFrom(...FOODS)
const servings = fc.integer({ min: 1, max: 80 }).map((n) => n / 4) // 0.25 .. 20 in quarters

describe('food database', () => {
  it('has about 120 foods with unique ids and names', () => {
    expect(FOODS.length).toBeGreaterThanOrEqual(110)
    expect(new Set(FOODS.map((f) => f.id)).size).toBe(FOODS.length)
    expect(new Set(FOODS.map((f) => normalize(f.name))).size).toBe(FOODS.length)
  })
  it('has sane per-serving numbers: non-negative, and calories roughly match the macros', () => {
    for (const f of FOODS) {
      for (const v of [f.kcal, f.protein, f.carbs, f.fat, f.fiber, f.grams]) expect(v).toBeGreaterThanOrEqual(0)
      expect(f.kcal).toBeLessThanOrEqual(LIMITS.itemKcalMax)
      const fromMacros = 4 * f.protein + 4 * f.carbs + 9 * f.fat
      // loose: home recipes, alcohol-free, rounded values. Catches typos like 10x errors.
      expect(Math.abs(f.kcal - fromMacros), `${f.id}: ${f.kcal} vs ${fromMacros}`).toBeLessThanOrEqual(Math.max(30, 0.4 * f.kcal))
    }
  })
  it('covers the Indian staples asked for', () => {
    for (const id of ['roti', 'chapati-ghee', 'paratha-aloo', 'paratha-paneer', 'puri', 'naan', 'rice-brown', 'khichdi-moong', 'dal-makhani', 'rajma', 'chole', 'sambar', 'rasam', 'idli', 'dosa-masala', 'uttapam', 'upma', 'poha', 'dhokla', 'bhindi-sabzi', 'palak-paneer', 'baingan-bharta', 'paneer-tikka', 'paneer-butter-masala', 'raita', 'buttermilk', 'lassi-sweet', 'chai', 'egg-bhurji', 'chicken-curry', 'fish-curry', 'biryani-veg', 'biryani-chicken', 'pulao-veg', 'oats-water', 'milk-whole']) {
      expect(foodById(id), id).toBeDefined()
    }
  })
})

describe('food search', () => {
  it('returns nothing for an empty query', () => {
    expect(searchFoods('')).toEqual([])
    expect(searchFoods('   !! ')).toEqual([])
  })
  it('puts the exact-name match first, whatever the case or accents', () => {
    fc.assert(
      fc.property(food, fc.constantFrom('same', 'upper', 'lower', 'padded'), (f, mode) => {
        const q = mode === 'upper' ? f.name.toUpperCase() : mode === 'lower' ? f.name.toLowerCase() : mode === 'padded' ? `  ${f.name}  ` : f.name
        return searchFoods(q)[0]?.id === f.id
      }),
    )
  })
  it('ignores diacritics', () => {
    expect(searchFoods('Dāl Tadkā')[0].id).toBe('dal-tadka')
    expect(normalize('Crème  brûlée!')).toBe('creme brulee')
  })
  it('understands Hindi transliterations and aliases', () => {
    expect(searchFoods('roti')[0].id).toBe('roti')
    expect(searchFoods('chawal')[0].id).toBe('rice-white')
    expect(searchFoods('daal').slice(0, 6).every((f) => /dal/i.test(f.name) || f.aliases.some((a) => /daal/.test(a)))).toBe(true)
    expect(searchFoods('sabji').length).toBeGreaterThan(2)
    expect(searchFoods('dahi')[0].id).toBe('curd')
    expect(searchFoods('anda')[0].id).toBe('egg-boiled')
  })
  it('matches prefixes, substrings, several words in any order, and one-letter typos', () => {
    expect(searchFoods('poh')[0].id).toBe('poha')
    expect(searchFoods('tikka')[0].id).toBe('paneer-tikka')
    expect(searchFoods('tadka dal')[0].id).toBe('dal-tadka')
    expect(searchFoods('panner').some((f) => f.id === 'paneer-raw')).toBe(true)
    expect(searchFoods('zzzqqq')).toEqual([])
  })
  it('honours the limit and returns no duplicates', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 12 }), fc.integer({ min: 1, max: 30 }), (q, n) => {
        const r = searchFoods(q, n)
        return r.length <= n && new Set(r.map((f) => f.id)).size === r.length
      }),
    )
  })
})

describe('scaling and totals', () => {
  it('scales linearly (within rounding) and never goes negative', () => {
    fc.assert(
      fc.property(food, servings, servings, (f, a, b) => {
        const x = scaleMacros(f, a)
        const y = scaleMacros(f, a + b)
        const z = scaleMacros(f, b)
        const vals = [x, y, z].flatMap((m) => Object.values(m))
        return vals.every((v) => v >= 0) && Math.abs(y.kcal - (x.kcal + z.kcal)) <= 1 && Math.abs(y.protein - (x.protein + z.protein)) <= 0.11 && Math.abs(y.fat - (x.fat + z.fat)) <= 0.11
      }),
    )
  })
  it('scaling by 1 keeps the per-serving values and by 0 gives zeros', () => {
    const f = foodById('dal-tadka')!
    expect(scaleMacros(f, 1)).toEqual({ kcal: 180, protein: 9, carbs: 24, fat: 5, fiber: 6 })
    expect(Object.values(scaleMacros(f, 0)).every((v) => v === 0)).toBe(true)
    expect(Object.values(scaleMacros(f, -3)).every((v) => v === 0)).toBe(true)
  })
  it('meal totals are the sum of the items', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(food, servings), { minLength: 1, maxLength: 12 }), (pairs) => {
        const items = pairs.map(([f, s]) => itemFromFood(f, s))
        const m = mealFromDraft({ mealType: 'lunch', items, source: 'database' })
        const sum = (k: keyof MealItem) => items.reduce((a, i) => a + (i[k] as number), 0)
        return (
          Math.abs(m.kcal - sum('kcal')) <= 0.5 &&
          Math.abs(m.protein - sum('protein')) <= 0.05 &&
          Math.abs(m.carbs - sum('carbs')) <= 0.05 &&
          Math.abs(m.fat - sum('fat')) <= 0.05 &&
          Math.abs(m.fiber - sum('fiber')) <= 0.05 &&
          m.name.length <= LIMITS.nameMax
        )
      }),
    )
  })
  it('names a meal after its items unless a name is given, and drops blank notes', () => {
    const items = [itemFromFood(foodById('roti')!, 2), itemFromFood(foodById('dal-tadka')!)]
    expect(mealFromDraft({ mealType: 'dinner', items, source: 'database' }).name).toBe('Roti / Phulka, Dal tadka')
    const m = mealFromDraft({ mealType: 'dinner', name: ' Home dinner ', items, source: 'database', notes: '   ' })
    expect(m.name).toBe('Home dinner')
    expect(m.notes).toBeUndefined()
  })
})

describe('parseMeal', () => {
  it('turns the older flat payload into a single item', () => {
    const m = parseMeal({ mealType: 'lunch', name: 'Avocado', kcal: 485, protein: 24, carbs: 38, fat: 22 })!
    expect(m.items).toHaveLength(1)
    expect(m.items[0]).toMatchObject({ name: 'Avocado', servings: 1, kcal: 485 })
    expect(m.kcal).toBe(485)
    expect(m.source).toBe('manual')
  })
  it('rejects unknown meal types and non-objects', () => {
    expect(parseMeal({ mealType: 'brunch', name: 'x' })).toBeNull()
    expect(parseMeal(null)).toBeNull()
    expect(parseMeal('lunch')).toBeNull()
  })
  it('never throws on arbitrary input', () => {
    fc.assert(fc.property(fc.anything(), (x) => { parseMeal(x); return true }))
  })
  it('round-trips what mealFromDraft produces', () => {
    const m = mealFromDraft({ mealType: 'snack', items: [itemFromFood(foodById('apple')!, 1.5)], source: 'database', time: '16:30' })
    expect(parseMeal(m)).toEqual(m)
  })
})

describe('targets and meal guess', () => {
  it('defaults to 1800 kcal with simple macro splits', () => {
    expect(targetsFor(undefined)).toEqual({ kcal: 1800, protein: 90, carbs: 225, fat: 60, fiber: 25 })
    expect(targetsFor(2000).kcal).toBe(2000)
    expect(targetsFor(-5).kcal).toBe(1800)
  })
  it('guesses a meal from the hour', () => {
    expect(guessMealType(new Date(2025, 0, 1, 8))).toBe('breakfast')
    expect(guessMealType(new Date(2025, 0, 1, 13))).toBe('lunch')
    expect(guessMealType(new Date(2025, 0, 1, 17))).toBe('snack')
    expect(guessMealType(new Date(2025, 0, 1, 21))).toBe('dinner')
  })
})

const meal = (kcal: number, name = 'x'): MealData => ({ mealType: 'lunch', name, items: [{ name, servings: 1, kcal, protein: 1, carbs: 2, fat: 3, fiber: 0 }], source: 'manual', kcal, protein: 1, carbs: 2, fat: 3, fiber: 0 })
const TODAY = '2025-06-15'
const dayOffset = (n: number) => toISO(addDays(parseISO(TODAY), n))

describe('aggregation', () => {
  it('daySeries lists each of the N days exactly once, ending at the end date', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 31 }), (n) => {
        const s = daySeries(new Map(), TODAY, n)
        return s.length === n && s[n - 1].date === TODAY && new Set(s.map((d) => d.date)).size === n && s.every((d, i) => i === 0 || d.date > s[i - 1].date)
      }),
    )
  })
  it('partitions meals by day: the series totals equal the meals inside the window', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: -20, max: 1 }), fc.integer({ min: 0, max: 900 })), { maxLength: 40 }), fc.integer({ min: 1, max: 14 }), (entries, days) => {
        const meals = entries.map(([off, kcal]) => ({ date: dayOffset(off), data: meal(kcal) }))
        const byDate = dailyTotals(meals)
        const series = daySeries(byDate, TODAY, days)
        const inWindow = meals.filter((m) => m.date! >= series[0].date && m.date! <= TODAY)
        const seriesKcal = series.reduce((a, d) => a + d.kcal, 0)
        const seriesMeals = series.reduce((a, d) => a + d.meals, 0)
        const allKcal = [...byDate.values()].reduce((a, d) => a + d.kcal, 0)
        return seriesKcal === inWindow.reduce((a, m) => a + m.data.kcal, 0) && seriesMeals === inWindow.length && allKcal === meals.reduce((a, m) => a + m.data.kcal, 0)
      }),
    )
  })
  it('ignores meals without a date', () => {
    expect(dailyTotals([{ date: null, data: meal(500) }]).size).toBe(0)
  })
  it('ranks frequent foods by count, then recency', () => {
    const m = (d: string, n: string) => ({ date: d, data: meal(100, n) })
    const f = frequentFoods([m('2025-06-01', 'Poha'), m('2025-06-02', 'Poha'), m('2025-06-03', 'Dal'), m('2025-06-05', 'Chai'), m('2025-06-04', 'Idli')])
    expect(f.map((x) => x.name)).toEqual(['Poha', 'Chai', 'Idli', 'Dal'])
    expect(frequentFoods([m('2025-06-01', 'A'), m('2025-06-02', 'B')], 1)).toHaveLength(1)
  })
})

describe('hydration', () => {
  const goal = 2000
  const water = (pairs: [number, number][]) => waterByDate(pairs.map(([off, ml]) => ({ date: dayOffset(off), data: { ml } })))
  it('sums ml per day and ignores bad entries', () => {
    const m = waterByDate([{ date: TODAY, data: { ml: 250 } }, { date: TODAY, data: { ml: 'x' } }, { date: TODAY, data: { ml: 500 } }, { date: null, data: { ml: 900 } }])
    expect(m.get(TODAY)).toBe(750)
    expect(m.size).toBe(1)
  })
  it('counts consecutive days ending today', () => {
    expect(hydrationStreak(water([[0, 2000], [-1, 2500], [-2, 2000]]), goal, TODAY)).toBe(3)
  })
  it('does not break the streak when today is not done yet', () => {
    expect(hydrationStreak(water([[0, 300], [-1, 2500], [-2, 2000]]), goal, TODAY)).toBe(2)
    expect(hydrationStreak(water([[0, 300]]), goal, TODAY)).toBe(0)
    expect(hydrationStreak(new Map(), goal, TODAY)).toBe(0)
  })
  it('stops at the first missed day', () => {
    expect(hydrationStreak(water([[0, 2000], [-1, 1999], [-2, 2000]]), goal, TODAY)).toBe(1)
    expect(hydrationStreak(water([[-2, 2000], [-3, 2000]]), goal, TODAY)).toBe(0)
  })
  it('matches a simple reference on random histories', () => {
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 30 }), (met) => {
        // met[i] = goal met i days ago
        const byDate = new Map(met.map((m, i) => [dayOffset(-i), m ? goal : 100] as const))
        let i = met[0] ? 0 : 1
        let n = 0
        while (i < met.length && met[i]) {
          n++
          i++
        }
        return hydrationStreak(byDate, goal, TODAY) === n
      }),
    )
  })
  it('marks the days that met the goal', () => {
    const s = waterSeries(water([[0, 2000], [-1, 1000]]), goal, TODAY, 3)
    expect(s.map((d) => d.met)).toEqual([false, false, true])
    expect(s.map((d) => d.ml)).toEqual([0, 1000, 2000])
  })
})

describe('profile', () => {
  it('reads waterReminders only when fully valid', () => {
    const ok = { enabled: true, everyMin: 90, from: '08:00', to: '21:00' }
    expect(parseProfile({ waterReminders: ok }).waterReminders).toEqual(ok)
    for (const bad of [{ ...ok, everyMin: 10 }, { ...ok, from: '8am' }, { ...ok, enabled: 'yes' }, 'daily', null]) {
      expect(parseProfile({ waterReminders: bad }).waterReminders).toBeUndefined()
    }
    expect(parseProfile({ calorieTargetKcal: 1900 }).calorieTargetKcal).toBe(1900)
  })
})
