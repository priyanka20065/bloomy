import type { ScannedItem } from './aiApi'
import { LIMITS, round1, type MealItem } from './nutrition'

const clamp = (n: unknown, min: number, max: number): number => {
  const x = typeof n === 'number' && Number.isFinite(n) ? n : 0
  return Math.min(max, Math.max(min, x))
}

/** One detected food as a meal item for one serving, within the meal limits. The server already clamps; this guards the UI. */
export function toMealItem(s: ScannedItem): MealItem {
  const grams = clamp(s.grams, 0, 10000)
  return {
    name: String(s.name ?? '').trim().slice(0, LIMITS.nameMax),
    servings: 1,
    ...(grams > 0 ? { grams: Math.round(grams) } : {}),
    kcal: Math.round(clamp(s.kcal, 0, LIMITS.itemKcalMax)),
    protein: round1(clamp(s.protein, 0, LIMITS.itemMacroMax)),
    carbs: round1(clamp(s.carbs, 0, LIMITS.itemMacroMax)),
    fat: round1(clamp(s.fat, 0, LIMITS.itemMacroMax)),
    fiber: round1(clamp(s.fiber, 0, LIMITS.itemMacroMax)),
  }
}

export type ConfidenceLevel = 'high' | 'medium' | 'low'
export const confidenceLevel = (c: number): ConfidenceLevel => (c >= 0.75 ? 'high' : c >= 0.5 ? 'medium' : 'low')
export const confidencePct = (c: number): number => Math.round(clamp(c, 0, 1) * 100)
