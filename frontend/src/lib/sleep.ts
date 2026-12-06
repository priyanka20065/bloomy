/**
 * Sleep logic: pure functions. A sleep_log belongs to the wake date (the morning she woke up).
 * Exports: DEFAULT_SLEEP_GOAL_MIN, SLEEP_GOAL_MIN, SLEEP_GOAL_MAX, DEFAULT_BEDTIME_REMINDER, SleepData, SleepEntry, isHHMM,
 * toMinutes, fromMinutes, sleepDuration, durationLabel, hoursOf, SleepForm, prepareSleep, sleepClientId, validGoal,
 * bedtimeSpread, averageBedtime, SleepSummary, summarise, MIN_SLEEP_NIGHTS, sleepInsights, sleepReaction.
 */
import type { BunnyState } from './bunny/states'
import type { Insight } from './wellness'
import { windowDays } from './wellness'

export const DEFAULT_SLEEP_GOAL_MIN = 480
export const SLEEP_GOAL_MIN = 240
export const SLEEP_GOAL_MAX = 720
export const DEFAULT_BEDTIME_REMINDER = { enabled: false, time: '22:00', minutesBefore: 30 }

export interface SleepData extends Record<string, unknown> {
  bedTime: string
  wakeTime: string
  durationMin: number
  quality?: number
  morningEnergy?: number
  awakenings?: number
  notes?: string
}
export interface SleepEntry extends SleepData {
  id: string
  date: string
}
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/
export const isHHMM = (v: unknown): v is string => typeof v === 'string' && HHMM_RE.test(v)
export const toMinutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
export const fromMinutes = (m: number): string => {
  const x = ((Math.round(m) % 1440) + 1440) % 1440
  return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`
}
/** Minutes asleep: (wake - bed + 1440) mod 1440, the same formula the server checks. Null when a time is invalid or the result is 0. */
export function sleepDuration(bedTime: string, wakeTime: string): number | null {
  if (!isHHMM(bedTime) || !isHHMM(wakeTime)) return null
  const d = (toMinutes(wakeTime) - toMinutes(bedTime) + 1440) % 1440
  return d >= 1 ? d : null
}
export function durationLabel(min: number): string {
  const m = Math.round(min)
  const h = Math.floor(m / 60)
  const r = m % 60
  return h === 0 ? `${r} min` : r === 0 ? `${h} h` : `${h} h ${r} min`
}
export const hoursOf = (e: { durationMin: number }): number => e.durationMin / 60

export interface SleepForm {
  bedTime: string
  wakeTime: string
  quality?: number
  morningEnergy?: number
  awakenings?: string
  notes?: string
}
/** Contract-shaped data from the form, or an error string. */
export function prepareSleep(f: SleepForm): { data: SleepData } | { error: string } {
  const durationMin = sleepDuration(f.bedTime, f.wakeTime)
  if (!isHHMM(f.bedTime) || !isHHMM(f.wakeTime)) return { error: 'Enter both times' }
  if (durationMin === null) return { error: 'Bedtime and wake time cannot be the same' }
  const data: SleepData = { bedTime: f.bedTime, wakeTime: f.wakeTime, durationMin }
  for (const k of ['quality', 'morningEnergy'] as const) {
    const v = f[k]
    if (v === undefined) continue
    if (!Number.isInteger(v) || v < 1 || v > 5) return { error: 'Ratings must be a whole number from 1 to 5' }
    data[k] = v
  }
  const aw = (f.awakenings ?? '').trim()
  if (aw) {
    const n = Number(aw)
    if (!Number.isInteger(n) || n < 0 || n > 20) return { error: 'Awakenings must be a whole number from 0 to 20' }
    data.awakenings = n
  }
  const notes = (f.notes ?? '').trim()
  if (notes.length > 1000) return { error: 'Notes can be at most 1,000 characters' }
  if (notes) data.notes = notes
  return { data }
}

export const sleepClientId = (date: string): string => `sleep-${date}`
export function validGoal(min: number): boolean {
  return Number.isInteger(min) && min >= SLEEP_GOAL_MIN && min <= SLEEP_GOAL_MAX
}

/** Bedtime as minutes on a line that does not break at midnight: times before noon count as after midnight (00:30 -> 1470). */
const bedLine = (hhmm: string): number => {
  const m = toMinutes(hhmm)
  return m < 720 ? m + 1440 : m
}
/**
 * Standard deviation of bedtimes in minutes (0 = identical every night). Midnight is handled: 23:50 and 00:10 differ by 20.
 * shortcut: bedtimes between 12:00 and 23:59 are the "evening", earlier ones "after midnight"; fine for sleepers, upgrade to circular statistics for noon bedtimes.
 */
export function bedtimeSpread(bedTimes: readonly string[]): number | null {
  const v = bedTimes.filter(isHHMM).map(bedLine)
  if (v.length < 2) return null
  const m = v.reduce((a, b) => a + b, 0) / v.length
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length)
}
export function averageBedtime(bedTimes: readonly string[]): string | null {
  const v = bedTimes.filter(isHHMM).map(bedLine)
  return v.length ? fromMinutes(v.reduce((a, b) => a + b, 0) / v.length) : null
}

export interface SleepSummary {
  days: string[]
  nights: number
  avgDurationMin: number | null
  minDurationMin: number | null
  maxDurationMin: number | null
  avgQuality: number | null
  avgBedtime: string | null
  /** Std. deviation of bedtimes in minutes, null under two nights. */
  bedtimeSpreadMin: number | null
  goalMetNights: number
}
/** Summary of the `n` days ending `today` (one night per wake date). */
export function summarise(entries: readonly SleepEntry[], today: string, n: number, goalMin: number): SleepSummary {
  const days = windowDays(today, n)
  const set = new Set(days)
  const list = entries.filter((e) => set.has(e.date))
  const dur = list.map((e) => e.durationMin)
  const q = list.map((e) => e.quality).filter((x): x is number => typeof x === 'number')
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
  return {
    days,
    nights: list.length,
    avgDurationMin: avg(dur),
    minDurationMin: dur.length ? Math.min(...dur) : null,
    maxDurationMin: dur.length ? Math.max(...dur) : null,
    avgQuality: avg(q),
    avgBedtime: averageBedtime(list.map((e) => e.bedTime)),
    bedtimeSpreadMin: bedtimeSpread(list.map((e) => e.bedTime)),
    goalMetNights: list.filter((e) => e.durationMin >= goalMin).length,
  }
}

export const MIN_SLEEP_NIGHTS = 5
/** Gentle notes from real nights. Each needs at least MIN_SLEEP_NIGHTS nights in the last 14 days. */
export function sleepInsights(entries: readonly SleepEntry[], today: string, goalMin: number): Insight[] {
  const s = summarise(entries, today, 14, goalMin)
  if (s.nights < MIN_SLEEP_NIGHTS) return []
  const out: Insight[] = []
  out.push({ id: 'goal-met', text: `You reached your sleep goal on ${s.goalMetNights} of ${s.nights} logged nights.` })
  if (s.bedtimeSpreadMin !== null) {
    out.push({
      id: 'bedtime',
      text: s.bedtimeSpreadMin <= 30 ? 'Your bedtimes were fairly steady over the last two weeks.' : 'Your bedtimes varied quite a bit over the last two weeks. A similar time most nights can feel restful.',
    })
  }
  const rated = entries.filter((e) => typeof e.morningEnergy === 'number' && windowDays(today, 14).includes(e.date))
  const long = rated.filter((e) => e.durationMin >= goalMin)
  const short = rated.filter((e) => e.durationMin < goalMin)
  if (long.length >= 2 && short.length >= 2) {
    const avg = (xs: SleepEntry[]) => xs.reduce((a, e) => a + (e.morningEnergy as number), 0) / xs.length
    if (avg(long) - avg(short) >= 0.75) out.push({ id: 'energy', text: 'Your morning energy was higher after nights when you slept closer to your goal.' })
  }
  return out
}

/** Bunny reaction for a saved night: good quality is happy, poor quality is a gentle sleepy line. */
export function sleepReaction(quality: number | undefined): { state: BunnyState; line: string } | null {
  if (quality === undefined) return null
  if (quality >= 4) return { state: 'happy', line: 'A good night helps everything feel lighter. I am so glad!' }
  if (quality <= 2) return { state: 'sleepy', line: 'Rough nights happen. Rest when you can, and be kind to yourself today.' }
  return null
}
