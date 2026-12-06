import { addDays, daysBetween, parseISO, toISO } from './dates'

export const PLANTS = [
  { id: 'sunflower', label: 'Sunflower' },
  { id: 'tulip', label: 'Tulip' },
  { id: 'daisy', label: 'Daisy' },
  { id: 'rose', label: 'Rose' },
  { id: 'lavender', label: 'Lavender' },
  { id: 'cactus', label: 'Cactus' },
] as const
export type PlantKind = (typeof PLANTS)[number]['id']

export const WEEKDAYS: readonly { day: number; short: string; label: string }[] = [
  { day: 0, short: 'Sun', label: 'Sunday' },
  { day: 1, short: 'Mon', label: 'Monday' },
  { day: 2, short: 'Tue', label: 'Tuesday' },
  { day: 3, short: 'Wed', label: 'Wednesday' },
  { day: 4, short: 'Thu', label: 'Thursday' },
  { day: 5, short: 'Fri', label: 'Friday' },
  { day: 6, short: 'Sat', label: 'Saturday' },
]

export const HABIT_LIMITS = { name: 60, unit: 20, why: 200, target: 20, note: 300 } as const

export interface HabitData extends Record<string, unknown> {
  name: string
  plant: PlantKind
  days?: number[]
  target?: number
  unit?: string
  reminderTime?: string
  archived?: boolean
  why?: string
}
export interface Habit extends HabitData {
  id: string
  date: string | null
  createdAt?: string
}
export interface HabitLogData extends Record<string, unknown> {
  habitId: string
  count: number
  note?: string
}
export interface HabitLog extends HabitLogData {
  id: string
  date: string
}

export const habitLogClientId = (habitId: string, date: string): string => `habit-${habitId}-${date}`

const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n)

export function buildHabit(input: Partial<HabitData>): { data: HabitData } | { error: string } {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!name) return { error: 'Give your habit a name' }
  if (name.length > HABIT_LIMITS.name) return { error: `Habit names can be at most ${HABIT_LIMITS.name} characters` }
  const plant = PLANTS.find((p) => p.id === input.plant)?.id
  if (!plant) return { error: 'Pick a plant for your habit' }
  const data: HabitData = { name, plant }
  if (input.days !== undefined) {
    const days = Array.isArray(input.days) ? [...new Set(input.days.filter((d): d is number => isInt(d) && d >= 0 && d <= 6))].sort((a, b) => a - b) : []
    if (days.length === 0) return { error: 'Pick at least one day' }
    if (days.length < 7) data.days = days
  }
  if (input.target !== undefined) {
    if (!isInt(input.target) || input.target < 1 || input.target > HABIT_LIMITS.target) return { error: `Daily goal must be from 1 to ${HABIT_LIMITS.target}` }
    if (input.target > 1) data.target = input.target
  }
  const unit = typeof input.unit === 'string' ? input.unit.trim() : ''
  if (unit.length > HABIT_LIMITS.unit) return { error: `Units can be at most ${HABIT_LIMITS.unit} characters` }
  if (unit) data.unit = unit
  const why = typeof input.why === 'string' ? input.why.trim() : ''
  if (why.length > HABIT_LIMITS.why) return { error: `Your reason can be at most ${HABIT_LIMITS.why} characters` }
  if (why) data.why = why
  if (typeof input.reminderTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(input.reminderTime)) data.reminderTime = input.reminderTime
  if (input.archived === true) data.archived = true
  return { data }
}

/** The record date, else the local day the habit was created. */
export function startDay(habit: Pick<Habit, 'date' | 'createdAt'>): string | null {
  if (habit.date) return habit.date
  if (habit.createdAt) {
    const d = new Date(habit.createdAt)
    if (!Number.isNaN(d.getTime())) return toISO(d)
  }
  return null
}

export function isDueOn(habit: Habit, date: string): boolean {
  const start = startDay(habit)
  if (start && date < start) return false
  return !habit.days || habit.days.length === 0 || habit.days.includes(parseISO(date).getDay())
}

export const targetOf = (habit: Pick<Habit, 'target'>): number => habit.target ?? 1

export function countOn(logs: readonly HabitLog[], habitId: string, date: string): number {
  return logs.find((l) => l.habitId === habitId && l.date === date)?.count ?? 0
}

export const isDoneOn = (habit: Habit, logs: readonly HabitLog[], date: string): boolean => countOn(logs, habit.id, date) >= targetOf(habit)

// shortcut: scans at most this many days back, which covers the 400 days of logs the app loads.
const MAX_SCAN = 800

/** Due days (oldest first) from the habit's start (or first log) up to today. */
function dueDays(habit: Habit, logs: readonly HabitLog[], today: string): string[] {
  let lo = startDay(habit)
  if (!lo) lo = logs.filter((l) => l.habitId === habit.id).reduce<string | null>((m, l) => (m === null || l.date < m ? l.date : m), null)
  if (!lo || lo > today) return []
  const span = Math.min(daysBetween(parseISO(lo), parseISO(today)), MAX_SCAN)
  const first = parseISO(today)
  const out: string[] = []
  for (let i = span; i >= 0; i--) {
    const d = toISO(addDays(first, -i))
    if (isDueOn(habit, d)) out.push(d)
  }
  return out
}

export function streak(habit: Habit, logs: readonly HabitLog[], today: string): { current: number; best: number } {
  const days = dueDays(habit, logs, today)
  let best = 0
  let run = 0
  for (const d of days) {
    run = isDoneOn(habit, logs, d) ? run + 1 : 0
    if (run > best) best = run
  }
  let end = days.length - 1
  if (end >= 0 && days[end] === today && !isDoneOn(habit, logs, today)) end--
  let current = 0
  for (let i = end; i >= 0 && isDoneOn(habit, logs, days[i]); i--) current++
  return { current, best }
}

export function completionRate(habit: Habit, logs: readonly HabitLog[], today: string, days = 30): number | null {
  const from = toISO(addDays(parseISO(today), -(days - 1)))
  const due = dueDays(habit, logs, today).filter((d) => d >= from && (d !== today || isDoneOn(habit, logs, d)))
  if (due.length === 0) return null
  return due.filter((d) => isDoneOn(habit, logs, d)).length / due.length
}

/** Days on which the habit was fully done. */
export function totalDone(habit: Habit, logs: readonly HabitLog[]): number {
  const t = targetOf(habit)
  return new Set(logs.filter((l) => l.habitId === habit.id && l.count >= t).map((l) => l.date)).size
}

export type GrowthStage = 0 | 1 | 2 | 3 | 4
export const STAGE_LABEL: Record<GrowthStage, string> = { 0: 'Seed', 1: 'Sprout', 2: 'Growing', 3: 'Budding', 4: 'In bloom' }

export function growthStage(total: number): GrowthStage {
  return total >= 14 ? 4 : total >= 7 ? 3 : total >= 3 ? 2 : total >= 1 ? 1 : 0
}

/** A gentle nudge: it has been watered before, but the last 3 due days were missed. */
export function isThirsty(habit: Habit, logs: readonly HabitLog[], today: string): boolean {
  if (totalDone(habit, logs) < 1) return false
  const before = dueDays(habit, logs, today).filter((d) => d < today).slice(-3)
  return before.length === 3 && before.every((d) => !isDoneOn(habit, logs, d))
}

export const STREAK_MILESTONES: readonly number[] = [3, 7, 14, 21, 30, 50, 100, 200, 365]

export function todaySummary(habits: readonly Habit[], logs: readonly HabitLog[], today: string): { due: number; done: number } {
  const due = habits.filter((h) => !h.archived && isDueOn(h, today))
  return { due: due.length, done: due.filter((h) => isDoneOn(h, logs, today)).length }
}

export function scheduleLabel(habit: Pick<Habit, 'days'>): string {
  const days = [...new Set(habit.days ?? [])].sort((a, b) => a - b)
  if (days.length === 0 || days.length === 7) return 'Every day'
  const key = days.join(',')
  if (key === '1,2,3,4,5') return 'Weekdays'
  if (key === '0,6') return 'Weekends'
  return days.map((d) => WEEKDAYS[d].short).join(', ')
}
