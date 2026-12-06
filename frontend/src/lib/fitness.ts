/**
 * Fitness logic: steps, workouts, goals and routine suggestions. Pure functions; wording is never punishing.
 * Exports: ActivityGoals (re-export), ACTIVITY_CATEGORIES, ActivityCategory, CATEGORY_NAME, INTENSITIES, Intensity, DEFAULT_GOALS, GOAL_LIMITS, resolveGoals,
 * validGoals, StepsData, ActivityData, ActivityEntry, stepsClientId, STEP_LENGTH_M, estimateDistanceKm, goalProgress,
 * crossedGoal, prepareSteps, WorkoutForm, prepareActivity, DayActivity, dayActivities, WeekStats, weekStats, WeekBucket,
 * weeklyBuckets, lowEnergyToday, suggestRoutines, mmss, stepIndexAt, fitnessReaction.
 */
import { ROUTINES, type Routine } from '../data/routines'
import type { ActivityGoals } from './profile'
import { windowDays } from './wellness'
export type { ActivityGoals } from './profile'

export const ACTIVITY_CATEGORIES = ['walking', 'yoga', 'stretching', 'beginner', 'home', 'relaxation', 'other'] as const
export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number]
export const CATEGORY_NAME: Record<ActivityCategory, string> = {
  walking: 'Walking', yoga: 'Yoga', stretching: 'Stretching', beginner: 'Beginner', home: 'Home workout', relaxation: 'Relaxation', other: 'Other',
}
export const INTENSITIES = ['light', 'moderate', 'vigorous'] as const
export type Intensity = (typeof INTENSITIES)[number]

export const DEFAULT_GOALS: ActivityGoals = { stepsPerDay: 7000, activeMinPerWeek: 150, workoutsPerWeek: 3 }
export const GOAL_LIMITS = {
  stepsPerDay: [1000, 50000],
  activeMinPerWeek: [30, 1500],
  workoutsPerWeek: [0, 21],
} as const
export const resolveGoals = (g: ActivityGoals | undefined): ActivityGoals => g ?? DEFAULT_GOALS
export function validGoals(g: ActivityGoals): boolean {
  return (Object.keys(GOAL_LIMITS) as (keyof ActivityGoals)[]).every((k) => Number.isInteger(g[k]) && g[k] >= GOAL_LIMITS[k][0] && g[k] <= GOAL_LIMITS[k][1])
}

export interface StepsData extends Record<string, unknown> {
  steps: number
  distanceKm?: number
  source?: 'manual' | 'device'
}
export interface ActivityData extends Record<string, unknown> {
  category: ActivityCategory
  name: string
  durationMin: number
  intensity?: Intensity
  time?: string
  distanceKm?: number
  kcal?: number
  routineId?: string
  notes?: string
}
export interface ActivityEntry extends ActivityData {
  id: string
  date: string
}
export const stepsClientId = (date: string): string => `steps-${date}`

/** Average stride used for the distance estimate. */
export const STEP_LENGTH_M = 0.75
/** Estimated kilometres for a step count (steps x 0.75 m), to two decimals. Never negative. */
export const estimateDistanceKm = (steps: number): number => Math.round((Math.max(0, steps) * STEP_LENGTH_M) / 10) / 100
/** 0..1 progress toward a goal. */
export function goalProgress(value: number, goal: number): number {
  if (!(goal > 0) || !Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value / goal))
}
/** True the first time a save takes today's steps from below the goal to the goal or more. */
export const crossedGoal = (before: number, after: number, goal: number): boolean => before < goal && after >= goal

export function prepareSteps(rawSteps: string, rawKm: string): { data: StepsData } | { error: string } {
  const s = rawSteps.trim()
  if (!s) return { error: 'Enter your steps' }
  const n = Number(s)
  if (!Number.isInteger(n) || n < 0 || n > 100000) return { error: 'Steps must be a whole number from 0 to 100,000' }
  const data: StepsData = { steps: n, source: 'manual' }
  if (rawKm.trim()) {
    const km = Number(rawKm)
    if (!Number.isFinite(km) || km < 0 || km > 200) return { error: 'Distance must be between 0 and 200 km' }
    data.distanceKm = km
  }
  return { data }
}
export interface WorkoutForm {
  category: ActivityCategory
  name: string
  durationMin: string
  intensity?: Intensity
  distanceKm: string
  notes: string
  time?: string
  routineId?: string
}
export function prepareActivity(f: WorkoutForm): { data: ActivityData } | { error: string } {
  if (!(ACTIVITY_CATEGORIES as readonly string[]).includes(f.category)) return { error: 'Pick a category' }
  if (f.intensity && !(INTENSITIES as readonly string[]).includes(f.intensity)) return { error: 'Pick light, moderate or vigorous' }
  if (f.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(f.time)) return { error: 'Enter a valid time' }
  if (f.routineId && !/^[a-z0-9-]{1,40}$/.test(f.routineId)) return { error: 'Unknown routine' }
  const name = f.name.trim()
  if (!name || name.length > 120) return { error: 'Give the workout a name (up to 120 characters)' }
  const d = Number(f.durationMin)
  if (!f.durationMin.trim() || !Number.isInteger(d) || d < 1 || d > 600) return { error: 'Minutes must be a whole number from 1 to 600' }
  const data: ActivityData = { category: f.category, name, durationMin: d }
  if (f.intensity) data.intensity = f.intensity
  if (f.time) data.time = f.time
  if (f.distanceKm.trim()) {
    const km = Number(f.distanceKm)
    if (!Number.isFinite(km) || km < 0 || km > 200) return { error: 'Distance must be between 0 and 200 km' }
    data.distanceKm = km
  }
  if (f.routineId) data.routineId = f.routineId
  const notes = f.notes.trim()
  if (notes.length > 1000) return { error: 'Notes can be at most 1,000 characters' }
  if (notes) data.notes = notes
  return { data }
}

export interface DayActivity {
  date: string
  steps: number | null
  activeMin: number
  workouts: number
}
/** One DayActivity per date: steps from steps_log, minutes and workouts from activity_log. */
export function dayActivities(days: readonly string[], steps: ReadonlyMap<string, number>, activities: readonly ActivityEntry[]): DayActivity[] {
  return days.map((date) => {
    const list = activities.filter((a) => a.date === date)
    return { date, steps: steps.get(date) ?? null, activeMin: list.reduce((s, a) => s + a.durationMin, 0), workouts: list.length }
  })
}
export interface WeekStats {
  activeMin: number
  workouts: number
  avgSteps: number | null
  daysWithSteps: number
}
export function weekStats(days: readonly DayActivity[]): WeekStats {
  const st = days.map((d) => d.steps).filter((v): v is number => v !== null)
  return {
    activeMin: days.reduce((s, d) => s + d.activeMin, 0),
    workouts: days.reduce((s, d) => s + d.workouts, 0),
    avgSteps: st.length ? st.reduce((a, b) => a + b, 0) / st.length : null,
    daysWithSteps: st.length,
  }
}
export interface WeekBucket {
  /** Dates, oldest first. Buckets of 7 days counted back from today, oldest bucket first. */
  days: string[]
  stats: WeekStats
}
/** Splits the last `weeks` x 7 days into consecutive 7-day buckets. Every day lands in exactly one bucket. */
export function weeklyBuckets(today: string, weeks: number, byDate: ReadonlyMap<string, DayActivity>): WeekBucket[] {
  const all = windowDays(today, weeks * 7)
  return Array.from({ length: weeks }, (_, w) => {
    const days = all.slice(w * 7, w * 7 + 7)
    return { days, stats: weekStats(days.map((d) => byDate.get(d) ?? { date: d, steps: null, activeMin: 0, workouts: 0 })) }
  })
}

/** Low energy today: a tired or sad mood, or energy 2 or lower (1..5). */
export function lowEnergyToday(input: { moods?: readonly string[]; energy?: number }): boolean {
  return (input.moods ?? []).some((m) => m === 'tired' || m === 'sad') || (typeof input.energy === 'number' && input.energy <= 2)
}
/** The routines to show: only gentle ones on a low-energy day, optionally one category. */
export function suggestRoutines(lowEnergy: boolean, category?: string, all: readonly Routine[] = ROUTINES): Routine[] {
  return all.filter((r) => (!lowEnergy || r.gentle) && (!category || r.category === category))
}
export const mmss = (sec: number): string => {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
/** Which step cue to show while counting down: the routine's time is split evenly across its steps. */
export function stepIndexAt(elapsedSec: number, totalSec: number, steps: number): number {
  if (steps <= 0 || totalSec <= 0) return 0
  return Math.min(steps - 1, Math.max(0, Math.floor((elapsedSec / totalSec) * steps)))
}
export function fitnessReaction(durationMin: number): { state: 'motivational' | 'excited'; line: string } {
  return durationMin >= 30
    ? { state: 'excited', line: 'Look at you go! That was a lovely long session.' }
    : { state: 'motivational', line: 'Nice, every little bit of movement counts!' }
}
