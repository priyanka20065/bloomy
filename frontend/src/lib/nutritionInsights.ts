/**
 * Nutrition Insights: pure summaries and gentle pattern notes from real meal and water records.
 * Nothing here invents data. A note needs at least MIN_INSIGHT_MEALS_DAYS logged days, and the wording is
 * general wellness only (no diagnosis, no medicine, no doses).
 */
import { parseISO } from './dates'
import {
  MEAL_TYPES,
  dailyTotals,
  frequentFoods,
  round1,
  sumMacros,
  type DatedMeal,
  type DayTotals,
  type Frequent,
  type Macros,
  type MealType,
} from './nutrition'
import { windowDays, type Insight } from './wellness'

export type { Insight }
/** Logged days needed before any pattern note is shown. */
export const MIN_INSIGHT_MEALS_DAYS = 4
/** Meals logged with a time at or after this are counted as late. */
export const LATE_MEAL_FROM = '21:00'
/** Monday first. */
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

export interface InsightInput {
  meals: readonly DatedMeal[]
  /** Water ml by date (see waterByDate). */
  water: ReadonlyMap<string, number>
  waterGoalMl: number
  targets: Macros
  today: string
  /** 7 or 30. */
  days: number
  goals?: readonly string[]
  conditions?: readonly string[]
}

export interface MacroSplit {
  protein: number
  carbs: number
  fat: number
}
export interface NutritionSummary {
  days: string[]
  loggedDays: number
  mealCount: number
  /** Average per logged day; null with no logged day. */
  avg: Macros | null
  /** Average as a share of the target, 0..n (1 = on target). */
  vsTarget: Macros | null
  /** Share of calories from each macro, whole percent adding to 100; null when no macros were logged. */
  split: MacroSplit | null
  timing: { perType: Record<MealType, number>; timed: number; late: number; perDayAvg: number }
  topFoods: Frequent[]
  hydration: { daysWithWater: number; daysGoalMet: number; avgMl: number | null; series: { date: string; ml: number; met: boolean }[] }
  /** Average kcal per logged day for each weekday, Monday first; null where that weekday has no logged day. */
  weekday: { label: string; kcal: number | null }[]
  insights: Insight[]
}

/** Calories from protein 4, carbs 4, fat 9 kcal per gram, shown as whole percents that add to 100. */
export function macroSplit(m: Macros): MacroSplit | null {
  const p = m.protein * 4
  const c = m.carbs * 4
  const f = m.fat * 9
  const total = p + c + f
  if (!(total > 0)) return null
  const protein = Math.round((p / total) * 100)
  const carbs = Math.round((c / total) * 100)
  return { protein, carbs, fat: 100 - protein - carbs }
}

const mean = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length
const g = (n: number): string => String(Math.round(n))

/** Wording stays general wellness. Every returned note is checked against DIAGNOSTIC_WORDS in the tests. */
function notes(s: Omit<NutritionSummary, 'insights'>, input: InsightInput): Insight[] {
  const out: Insight[] = []
  if (s.loggedDays < MIN_INSIGHT_MEALS_DAYS || !s.avg || !s.vsTarget) return out
  const basis = `${s.loggedDays} logged days`
  if (s.vsTarget.fiber < 0.7) out.push({ id: 'fiber-low', text: `Fibre averaged about ${g(s.avg.fiber)} g a day over ${basis}, below the ${input.targets.fiber} g guide. Dal, vegetables, fruit and whole grains are easy ways to add some.` })
  else if (s.vsTarget.fiber >= 1) out.push({ id: 'fiber-good', text: `Fibre averaged about ${g(s.avg.fiber)} g a day over ${basis}, in line with the ${input.targets.fiber} g guide. Nicely done.` })
  if (s.vsTarget.protein < 0.75) out.push({ id: 'protein-low', text: `Protein averaged about ${g(s.avg.protein)} g a day over ${basis}, under the ~${input.targets.protein} g guide. Paneer, curd, eggs, dal or sprouts can top it up.` })
  if (s.split && s.split.carbs >= 60) out.push({ id: 'carb-heavy', text: `About ${s.split.carbs}% of your logged calories came from carbs over ${basis}. Pairing rice or roti with dal, curd or vegetables is a gentle way to balance a plate.` })
  if (s.timing.timed >= MIN_INSIGHT_MEALS_DAYS && s.timing.late >= 3) out.push({ id: 'late-meals', text: `${s.timing.late} of your ${s.timing.timed} timed meals were at or after 9 pm. If it suits you, an earlier dinner is something some people like to try.` })
  const h = s.hydration
  if (h.daysWithWater >= MIN_INSIGHT_MEALS_DAYS) {
    if (h.daysGoalMet >= Math.ceil(s.days.length * 0.7)) out.push({ id: 'hydration-steady', text: `You reached your water goal on ${h.daysGoalMet} of the last ${s.days.length} days. Steady sipping is a lovely habit.` })
    else if (h.daysGoalMet <= Math.floor(s.days.length * 0.3)) out.push({ id: 'hydration-low', text: `You reached your water goal on ${h.daysGoalMet} of the last ${s.days.length} days. A glass with each meal is one small way to nudge it up.` })
  }
  // Goal-aware tips: only when the profile names the goal or condition, always general wellness.
  const wants = [...(input.goals ?? []), ...(input.conditions ?? [])].map((x) => x.toLowerCase())
  if (wants.some((x) => x.includes('pcos'))) out.push({ id: 'tip-pcos', text: 'General wellness tip for your PCOS goal: many people find meals with protein and fibre alongside carbs more satisfying and steadier through the day.' })
  if (wants.some((x) => x.includes('liver'))) out.push({ id: 'tip-liver', text: 'General wellness tip for your liver-friendly goal: vegetables, whole grains and lighter cooking oil are easy swaps, and sweet drinks and fried snacks are worth keeping occasional.' })
  return out
}

export function summarize(input: InsightInput): NutritionSummary {
  const days = windowDays(input.today, input.days)
  const inWindow = new Set(days)
  const meals = input.meals.filter((m) => m.date !== null && inWindow.has(m.date))
  const byDate = dailyTotals(meals)
  const logged: DayTotals[] = days.flatMap((d) => (byDate.has(d) ? [byDate.get(d)!] : []))

  const avg: Macros | null = logged.length
    ? (() => {
        const n = logged.length
        const t = sumMacros(logged)
        // Average of already-rounded daily totals, rounded the same way, so it stays between the smallest and largest day.
        return { kcal: Math.round(t.kcal / n), protein: round1(t.protein / n), carbs: round1(t.carbs / n), fat: round1(t.fat / n), fiber: round1(t.fiber / n) }
      })()
    : null
  const ratio = (a: number, t: number) => (t > 0 ? Math.round((a / t) * 100) / 100 : 0)
  const vsTarget = avg
    ? { kcal: ratio(avg.kcal, input.targets.kcal), protein: ratio(avg.protein, input.targets.protein), carbs: ratio(avg.carbs, input.targets.carbs), fat: ratio(avg.fat, input.targets.fat), fiber: ratio(avg.fiber, input.targets.fiber) }
    : null

  const perType = Object.fromEntries(MEAL_TYPES.map((t) => [t, 0])) as Record<MealType, number>
  let timed = 0
  let late = 0
  for (const m of meals) {
    perType[m.data.mealType] += 1
    if (m.data.time) {
      timed += 1
      if (m.data.time >= LATE_MEAL_FROM) late += 1
    }
  }

  const waterDays = days.map((date) => {
    const ml = input.water.get(date) ?? 0
    return { date, ml, met: input.waterGoalMl > 0 && ml >= input.waterGoalMl }
  })
  const withWater = waterDays.filter((d) => d.ml > 0)

  const sums: number[] = Array(7).fill(0)
  const counts: number[] = Array(7).fill(0)
  for (const d of logged) {
    const ix = (parseISO(d.date).getDay() + 6) % 7
    sums[ix] += d.kcal
    counts[ix] += 1
  }

  const base: Omit<NutritionSummary, 'insights'> = {
    days,
    loggedDays: logged.length,
    mealCount: meals.length,
    avg,
    vsTarget,
    split: avg ? macroSplit(avg) : null,
    timing: { perType, timed, late, perDayAvg: logged.length ? round1(meals.length / logged.length) : 0 },
    topFoods: frequentFoods(meals, 5),
    hydration: {
      daysWithWater: withWater.length,
      daysGoalMet: waterDays.filter((d) => d.met).length,
      avgMl: withWater.length ? Math.round(mean(withWater.map((d) => d.ml))) : null,
      series: waterDays,
    },
    weekday: WEEKDAYS.map((label, i) => ({ label, kcal: counts[i] ? Math.round(sums[i] / counts[i]) : null })),
  }
  return { ...base, insights: notes(base, input) }
}
