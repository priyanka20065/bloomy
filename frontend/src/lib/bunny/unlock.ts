/**
 * Unlock_Engine pure logic: folds records into per-day activity, counts Activity_Counts over day ranges,
 * evaluates Unlock_Rules and merges the Unlocked_List. No React, no network.
 */
import { cycleInfo, type CycleInput } from '../cycle'
import { parseISO, toISO } from '../dates'
import { DEFAULT_WATER_GOAL_ML } from '../hooks/useWater'
import { ISO_DATE, type BloomlyProfile } from '../profile'
import type { RecordView } from '../records'
import { ITEM_CATALOG, UNLOCKABLE_IDS, type ActivityMetric, type UnlockRule } from './catalog'

export interface ActivityCounts {
  onboardingCompleted: 0 | 1
  activeDays: number
  waterGoalDays: number
  mealsLogged: number
  periodDaysLogged: number
}

/** Per-day activity: total water ml, meal record count, and days with at least one symptom selected. */
export interface DayFold {
  waterMl: Map<string, number>
  meals: Map<string, number>
  symptomDays: Set<string>
}

export interface CountContext {
  goalMl: number
  cycle: { hasData: boolean; input: CycleInput }
}

export interface RangeCounts {
  water: number
  meals: number
  period: number
}

/** Highest value the Profile_API accepts for a progress count key (13.6). */
const MAX_COUNT = 100_000

/** True for a real calendar date written as YYYY-MM-DD (rejects 2024-02-30 and similar). */
export const isValidDay = (s: unknown): s is string =>
  typeof s === 'string' && ISO_DATE.test(s) && toISO(parseISO(s)) === s

const usableDay = (r: RecordView, today: string): string | null =>
  isValidDay(r.date) && r.date <= today ? r.date : null

/** Records without a valid ISO date or dated after `today` are ignored. A symptom record counts only when data.selected is a non-empty array. */
export function foldRecords(water: RecordView[], meals: RecordView[], symptoms: RecordView[], today: string): DayFold {
  const fold: DayFold = { waterMl: new Map(), meals: new Map(), symptomDays: new Set() }
  for (const r of water) {
    const day = usableDay(r, today)
    if (!day) continue
    fold.waterMl.set(day, (fold.waterMl.get(day) ?? 0) + (Number(r.data?.ml) || 0))
  }
  for (const r of meals) {
    const day = usableDay(r, today)
    if (!day) continue
    fold.meals.set(day, (fold.meals.get(day) ?? 0) + 1)
  }
  for (const r of symptoms) {
    const day = usableDay(r, today)
    const selected = r.data?.selected
    if (day && Array.isArray(selected) && selected.length > 0) fold.symptomDays.add(day)
  }
  return fold
}

/** One day's contribution to Water_Goal_Days, Meals_Logged and Period_Days_Logged. */
export function dayCounts(f: DayFold, day: string, ctx: CountContext): RangeCounts {
  return {
    water: (f.waterMl.get(day) ?? 0) >= ctx.goalMl ? 1 : 0,
    meals: f.meals.get(day) ?? 0,
    period:
      f.symptomDays.has(day) && ctx.cycle.hasData && cycleInfo(ctx.cycle.input, parseISO(day)).phase === 'menstrual'
        ? 1
        : 0,
  }
}

/** Sum of dayCounts over every day in f where from <= day <= to. `from = null` means no lower bound. */
export function countRange(f: DayFold, from: string | null, to: string, ctx: CountContext): RangeCounts {
  const days = new Set<string>([...f.waterMl.keys(), ...f.meals.keys(), ...f.symptomDays])
  const sum: RangeCounts = { water: 0, meals: 0, period: 0 }
  for (const day of days) {
    if ((from !== null && day < from) || day > to) continue
    const c = dayCounts(f, day, ctx)
    sum.water += c.water
    sum.meals += c.meals
    sum.period += c.period
  }
  return sum
}

/** Checkpoint is valid only when it is an ISO date before today; otherwise the engine recounts from scratch. */
export function validCheckpoint(p: BloomlyProfile, today: string): string | null {
  const c = p.bunnyCountedThrough
  return isValidDay(c) && c < today ? c : null
}

/** The user's water goal, with the same 2200 ml default that useWater uses. */
export function goalMlOf(p: Partial<BloomlyProfile>): number {
  const goal = Number(p.waterGoalMl)
  return goal > 0 ? goal : DEFAULT_WATER_GOAL_ML
}

/** Count context from the profile. Period days count only when the user entered a last period start. */
export function countContextOf(p: Partial<BloomlyProfile>): CountContext {
  const lastPeriodStart = isValidDay(p.lastPeriodStart) ? p.lastPeriodStart : undefined
  return {
    goalMl: goalMlOf(p),
    cycle: {
      hasData: !!lastPeriodStart,
      input: {
        lastPeriodStart: lastPeriodStart ?? '1970-01-01',
        cycleLength: p.cycleLength && p.cycleLength > 0 ? p.cycleLength : 28,
        periodLength: p.periodLength && p.periodLength > 0 ? p.periodLength : 5,
      },
    },
  }
}

/** Activity_Counts from the stored profile keys only (checkpoint values, no live records). */
export function countsFromProfile(p: Partial<BloomlyProfile>): ActivityCounts {
  return {
    onboardingCompleted: p.onboardingCompleted === true ? 1 : 0,
    activeDays: p.bunnyActiveDays ?? 0,
    waterGoalDays: p.bunnyWaterGoalDays ?? 0,
    mealsLogged: p.bunnyMealsLogged ?? 0,
    periodDaysLogged: p.bunnyPeriodDaysLogged ?? 0,
  }
}

const UNLOCKABLE_SET: ReadonlySet<string> = new Set(UNLOCKABLE_IDS)

/** Keeps only strings in UNLOCKABLE_IDS, removes duplicates, returns catalog order; never drops a valid stored id. */
export function mergeUnlocked(stored: readonly unknown[], add: readonly string[]): string[] {
  const keep = new Set<string>()
  for (const v of [...(Array.isArray(stored) ? stored : []), ...add]) {
    if (typeof v === 'string' && UNLOCKABLE_SET.has(v)) keep.add(v)
  }
  return UNLOCKABLE_IDS.filter((id) => keep.has(id))
}

const ruleMet = (r: UnlockRule, counts: ActivityCounts) => counts[r.metric] >= r.threshold

/** next = stored ∪ ids whose rule is met (catalog order); added = ids in next that were not stored. */
export function evaluateUnlocks(counts: ActivityCounts, stored: readonly unknown[]): { next: string[]; added: string[] } {
  const met = ITEM_CATALOG.filter((i) => i.unlock && ruleMet(i.unlock, counts)).map((i) => i.id)
  const next = mergeUnlocked(stored, met)
  const had = new Set(Array.isArray(stored) ? stored : [])
  return { next, added: next.filter((id) => !had.has(id)) }
}

/** Profile update that counts `today` as an active day, or null when today is already counted (8.9). */
export function nextActiveDay(
  p: Partial<BloomlyProfile>,
  today: string,
): { bunnyActiveDays: number; bunnyLastActiveDay: string } | null {
  if (p.bunnyLastActiveDay === today) return null
  return { bunnyActiveDays: Math.min(MAX_COUNT, (p.bunnyActiveDays ?? 0) + 1), bunnyLastActiveDay: today }
}

const UNIT: Record<Exclude<ActivityMetric, 'onboardingCompleted'>, [one: string, many: string]> = {
  activeDays: ['day', 'days'],
  waterGoalDays: ['day', 'days'],
  mealsLogged: ['meal', 'meals'],
  periodDaysLogged: ['period day', 'period days'],
}

/** Progress toward a rule for locked items (9.5), e.g. "3 of 7 days" or "1 of 1 meal". */
export function unlockProgress(
  r: UnlockRule,
  count: number,
): { current: number; threshold: number; met: boolean; text: string } {
  const threshold = r.threshold
  // NaN counts as 0; ±Infinity is clamped below, so +Infinity (met) shows the full threshold.
  const whole = Number.isNaN(count) ? 0 : Math.floor(count)
  const current = Math.min(Math.max(whole, 0), threshold)
  const met = count >= threshold
  if (r.metric === 'onboardingCompleted') return { current, threshold, met, text: met ? 'Done' : 'Not done yet' }
  const [one, many] = UNIT[r.metric]
  return { current, threshold, met, text: `${current} of ${threshold} ${threshold === 1 ? one : many}` }
}
