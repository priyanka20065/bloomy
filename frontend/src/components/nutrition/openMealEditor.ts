import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { LIMITS, MEAL_SOURCES, MEAL_TYPES, type MealDraft, type MealItem } from '../../lib/nutrition'

export const MEAL_DIARY_PATH = '/nutrition/meal-diary'

/**
 * Part B extension point. The food scanner turns a recognised plate into a `MealDraft` and calls
 * `openMealEditor(draft)`: the Meal Diary opens its editor on that draft so the person can check and fix it
 * before anything is saved. The draft travels in router state, so it is never written anywhere on its own.
 */
export function useOpenMealEditor(): (draft: MealDraft) => void {
  const navigate = useNavigate()
  return useCallback((draft: MealDraft) => navigate(MEAL_DIARY_PATH, { state: { draft } }), [navigate])
}

const isItem = (i: unknown): i is MealItem => {
  if (typeof i !== 'object' || i === null) return false
  const r = i as Record<string, unknown>
  return typeof r.name === 'string' && ['servings', 'kcal', 'protein', 'carbs', 'fat', 'fiber'].every((k) => typeof r[k] === 'number' && Number.isFinite(r[k]))
}

/** Reads a draft from router state; returns null unless it has the right shape. */
export function draftFromState(state: unknown): MealDraft | null {
  const d = (state as { draft?: unknown } | null)?.draft
  if (typeof d !== 'object' || d === null) return null
  const r = d as Record<string, unknown>
  if (!MEAL_TYPES.some((m) => m === r.mealType) || !MEAL_SOURCES.some((s) => s === r.source)) return null
  if (!Array.isArray(r.items) || r.items.length > LIMITS.maxItems || !r.items.every(isItem)) return null
  return d as MealDraft
}
