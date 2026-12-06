/**
 * Pure nutrition logic: meal model, scaling, totals, targets, daily and weekly aggregation, hydration streaks.
 * Everything here is an estimate drawn from the food database or from what the person typed in.
 */
import type { Food } from '../data/foods'
import { addDays, parseISO, toISO } from './dates'

export const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'] as const
export type MealType = (typeof MEAL_TYPES)[number]
export const MEAL_LABEL: Record<MealType, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' }
export const MEAL_ICON: Record<MealType, string> = { breakfast: 'free_breakfast', lunch: 'lunch_dining', dinner: 'dinner_dining', snack: 'cookie' }
export const MEAL_SOURCES = ['manual', 'database', 'scan'] as const
export type MealSource = (typeof MEAL_SOURCES)[number]

/** Limits shared with the backend (RecordRules.meal). */
export const LIMITS = { servingsMin: 0.25, servingsMax: 20, itemKcalMax: 5000, itemMacroMax: 1000, maxItems: 30, nameMax: 120, notesMax: 1000 } as const

export interface Macros {
  kcal: number
  protein: number
  carbs: number
  fat: number
  fiber: number
}
export const MACRO_KEYS = ['protein', 'carbs', 'fat', 'fiber'] as const
export const ZERO_MACROS: Macros = { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 }

/** One food in a meal. The macro numbers are the totals for `servings`, not per serving. */
export interface MealItem extends Macros {
  foodId?: string
  name: string
  servings: number
  grams?: number
}

/** Stored in `data` of a 'meal' record. Totals are the sum of the items. */
export interface MealData extends Macros {
  [k: string]: unknown
  mealType: MealType
  name: string
  items: MealItem[]
  source: MealSource
  time?: string
  notes?: string
}

/** A meal that is not saved yet. The food scanner (Part B) builds one and hands it to `openMealEditor`. */
export interface MealDraft {
  mealType: MealType
  name?: string
  items: MealItem[]
  source: MealSource
  time?: string
  notes?: string
  /** ISO date to log it on; defaults to today. */
  date?: string
}

/** Which meal a food most likely belongs to at this time of day (used to prefill, never to decide). */
export function guessMealType(now: Date = new Date()): MealType {
  const h = now.getHours()
  return h < 11 ? 'breakfast' : h < 16 ? 'lunch' : h < 19 ? 'snack' : 'dinner'
}

export const round1 = (n: number): number => Math.round(n * 10) / 10
const clampNum = (n: unknown, min: number, max: number): number => {
  const x = typeof n === 'number' && Number.isFinite(n) ? n : 0
  return Math.min(max, Math.max(min, x))
}

/** Macros for `servings` servings of a per-serving value. kcal is whole, the rest has one decimal. Linear in servings. */
export function scaleMacros(per: Macros, servings: number): Macros {
  const s = Math.max(0, servings)
  return {
    kcal: Math.round(per.kcal * s),
    protein: round1(per.protein * s),
    carbs: round1(per.carbs * s),
    fat: round1(per.fat * s),
    fiber: round1(per.fiber * s),
  }
}

export const perServing = (it: MealItem): Macros => {
  const s = it.servings > 0 ? it.servings : 1
  return { kcal: it.kcal / s, protein: it.protein / s, carbs: it.carbs / s, fat: it.fat / s, fiber: it.fiber / s }
}

export function itemFromFood(food: Food, servings = 1): MealItem {
  return { foodId: food.id, name: food.name, servings, grams: Math.round(food.grams * servings), ...scaleMacros(food, servings) }
}

export function sumMacros(list: readonly Macros[]): Macros {
  const t = { ...ZERO_MACROS }
  for (const m of list) {
    t.kcal += m.kcal
    t.protein += m.protein
    t.carbs += m.carbs
    t.fat += m.fat
    t.fiber += m.fiber
  }
  return { kcal: Math.round(t.kcal), protein: round1(t.protein), carbs: round1(t.carbs), fat: round1(t.fat), fiber: round1(t.fiber) }
}

export const mealTitle = (items: readonly MealItem[]): string => {
  const t = items.map((i) => i.name.trim()).filter(Boolean).join(', ')
  return (t || 'Meal').slice(0, LIMITS.nameMax)
}

/** Builds the record `data` from a draft: totals are summed from the items, the name defaults to the item names. */
export function mealFromDraft(d: MealDraft): MealData {
  const items = d.items.slice(0, LIMITS.maxItems).map((i) => ({ ...i, name: i.name.trim().slice(0, LIMITS.nameMax) }))
  const out: MealData = {
    mealType: d.mealType,
    name: (d.name?.trim() || mealTitle(items)).slice(0, LIMITS.nameMax),
    items,
    source: d.source,
    ...sumMacros(items),
  }
  if (d.time) out.time = d.time
  if (d.notes?.trim()) out.notes = d.notes.trim().slice(0, LIMITS.notesMax)
  return out
}

/** Reads a stored meal defensively. Older records (flat name and totals, no items) get one synthetic item. */
export function parseMeal(raw: unknown): MealData | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  const mealType = MEAL_TYPES.find((m) => m === r.mealType)
  if (!mealType) return null
  const name = typeof r.name === 'string' ? r.name : 'Meal'
  const num = (v: unknown, max: number) => clampNum(v, 0, max)
  const macros = (o: Record<string, unknown>, max: number): Macros => ({
    kcal: num(o.kcal, max),
    protein: num(o.protein, max),
    carbs: num(o.carbs, max),
    fat: num(o.fat, max),
    fiber: num(o.fiber, max),
  })
  let items: MealItem[] = []
  if (Array.isArray(r.items)) {
    items = r.items
      .filter((i): i is Record<string, unknown> => typeof i === 'object' && i !== null)
      .map((i) => ({
        ...(typeof i.foodId === 'string' ? { foodId: i.foodId } : {}),
        name: typeof i.name === 'string' ? i.name : 'Food',
        servings: clampNum(i.servings ?? 1, LIMITS.servingsMin, LIMITS.servingsMax),
        ...(typeof i.grams === 'number' ? { grams: i.grams } : {}),
        ...macros(i, LIMITS.itemKcalMax),
      }))
  }
  const totals = macros(r, 20000)
  if (items.length === 0) items = [{ name, servings: 1, ...totals }]
  const src = MEAL_SOURCES.find((s) => s === r.source) ?? 'manual'
  return {
    mealType,
    name,
    items,
    source: src,
    ...sumMacros(items),
    ...(typeof r.time === 'string' ? { time: r.time } : {}),
    ...(typeof r.notes === 'string' ? { notes: r.notes } : {}),
  }
}

// ---------- targets ----------

export const DEFAULT_KCAL_TARGET = 1800
/** Simple defaults: protein 20%, carbs 50%, fat 30% of calories, fibre 25 g. Estimates, not advice. */
export function targetsFor(kcal: number | undefined): Macros {
  const k = kcal && kcal > 0 ? kcal : DEFAULT_KCAL_TARGET
  return { kcal: k, protein: Math.round((k * 0.2) / 4), carbs: Math.round((k * 0.5) / 4), fat: Math.round((k * 0.3) / 9), fiber: 25 }
}

// ---------- aggregation ----------

export interface DatedMeal {
  date: string | null
  data: MealData
}
export interface DayTotals extends Macros {
  date: string
  meals: number
}

/** Totals for each date that has a meal. Records without a date are ignored. */
export function dailyTotals(meals: readonly DatedMeal[]): Map<string, DayTotals> {
  const groups = new Map<string, MealData[]>()
  for (const m of meals) {
    if (!m.date) continue
    groups.set(m.date, [...(groups.get(m.date) ?? []), m.data])
  }
  const out = new Map<string, DayTotals>()
  for (const [date, list] of groups) out.set(date, { date, meals: list.length, ...sumMacros(list) })
  return out
}

/** `days` consecutive dates ending at `end`, oldest first. Each date appears once, with zeros when nothing was logged. */
export function daySeries(byDate: ReadonlyMap<string, DayTotals>, end: string, days: number): DayTotals[] {
  const last = parseISO(end)
  return Array.from({ length: days }, (_, i) => {
    const date = toISO(addDays(last, i - (days - 1)))
    return byDate.get(date) ?? { date, meals: 0, ...ZERO_MACROS }
  })
}

export interface Frequent {
  key: string
  foodId?: string
  name: string
  /** Macros for one serving. */
  per: Macros
  count: number
  last: string
}

/** Most logged foods (by name), most frequent first, ties by most recent. */
export function frequentFoods(meals: readonly DatedMeal[], limit = 8): Frequent[] {
  const map = new Map<string, Frequent>()
  for (const m of meals) {
    for (const it of m.data.items) {
      const key = it.foodId ?? `n:${it.name.trim().toLowerCase()}`
      const prev = map.get(key)
      const last = m.date ?? ''
      if (prev) {
        prev.count += 1
        if (last > prev.last) prev.last = last
      } else {
        map.set(key, { key, foodId: it.foodId, name: it.name, per: perServing(it), count: 1, last })
      }
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || (a.last < b.last ? 1 : a.last > b.last ? -1 : 0) || a.name.localeCompare(b.name)).slice(0, limit)
}

// ---------- hydration ----------

export interface WaterDay {
  date: string
  ml: number
  met: boolean
}

/** Sum of water ml per date. */
export function waterByDate(list: readonly { date: string | null; data: { ml?: unknown } }[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const r of list) {
    if (!r.date) continue
    out.set(r.date, (out.get(r.date) ?? 0) + (Number(r.data?.ml) || 0))
  }
  return out
}

/** `days` dates ending at `end`, oldest first, with whether each reached `goal`. */
export function waterSeries(byDate: ReadonlyMap<string, number>, goal: number, end: string, days: number): WaterDay[] {
  const last = parseISO(end)
  return Array.from({ length: days }, (_, i) => {
    const date = toISO(addDays(last, i - (days - 1)))
    const ml = byDate.get(date) ?? 0
    return { date, ml, met: goal > 0 && ml >= goal }
  })
}

/**
 * Consecutive days with the goal met, counted back from today. A today that has not reached the goal yet does not
 * break the streak: counting then starts from yesterday.
 */
export function hydrationStreak(byDate: ReadonlyMap<string, number>, goal: number, today: string): number {
  const met = (d: string) => goal > 0 && (byDate.get(d) ?? 0) >= goal
  let day = parseISO(today)
  if (!met(toISO(day))) day = addDays(day, -1)
  let n = 0
  while (met(toISO(day))) {
    n += 1
    day = addDays(day, -1)
  }
  return n
}
