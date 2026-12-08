import { isSex, type Sex } from './sex'

/** Typed view of the untyped `user.profile` map. Parsing is defensive: wrong types are dropped, never thrown. */
export type ActivityLevel = 'low' | 'light' | 'moderate' | 'active'
export const ACTIVITY_LEVELS: ActivityLevel[] = ['low', 'light', 'moderate', 'active']

export interface NotificationPrefs {
  water: boolean
  meals: boolean
  period: boolean
  medicines: boolean
  tasks: boolean
  sleep: boolean
  mood: boolean
  selfCare: boolean
  quietStart?: string
  quietEnd?: string
  hidePreviews: boolean
}

export const NOTIFICATION_KEYS = ['water', 'meals', 'period', 'medicines', 'tasks', 'sleep', 'mood', 'selfCare'] as const

/** Water reminder schedule. Stored only; notifications are delivered from Phase 10. */
export interface WaterReminders {
  enabled: boolean
  /** 30..240 */
  everyMin: number
  from: string
  to: string
}

/** Bedtime reminder schedule. Stored only; notifications are delivered from Phase 10. */
export interface BedtimeReminder {
  enabled: boolean
  time: string
  /** 0..120 */
  minutesBefore: number
}
/** Activity goals; every field is required when the object is stored. */
export interface ActivityGoals {
  /** 1000..50000 */
  stepsPerDay: number
  /** 30..1500 */
  activeMinPerWeek: number
  /** 0..21 */
  workoutsPerWeek: number
}
export interface BloomlyProfile {
  goals: string[]
  age?: number
  /** 'female' | 'male' | 'other' | 'prefer_not'. Only 'male' hides cycle and PCOS features. */
  sex?: Sex
  heightCm?: number
  weightKg?: number
  conditions?: string[]
  allergies?: string[]
  medicines?: string[]
  /** True after the first structured medicine is saved. Once true, the backend keeps it true. */
  structuredMedicines?: boolean
  lastPeriodStart?: string
  lastPeriodEnd?: string
  cycleLength?: number
  periodLength?: number
  irregularCycles?: boolean
  /** Period Tracker: use the average of logged cycles for cycleLength. Treated as on when absent. */
  useLoggedCycleAverage?: boolean
  wakeTime?: string
  bedTime?: string
  activityLevel?: ActivityLevel
  notifications?: NotificationPrefs
  bunnyName?: string
  bunnyOutfit?: string
  bunnyAccessory?: string
  bunnyBackground?: string
  bunnyBow?: string
  bunnyHat?: string
  bunnyUnlocked?: string[]
  bunnyActiveDays?: number
  bunnyLastActiveDay?: string
  bunnyCountedThrough?: string
  bunnyWaterGoalDays?: number
  bunnyMealsLogged?: number
  bunnyPeriodDaysLogged?: number
  waterGoalMl?: number
  waterReminders?: WaterReminders
  /** Sleep goal in minutes, whole 240..720. */
  sleepGoalMin?: number
  bedtimeReminder?: BedtimeReminder
  activityGoals?: ActivityGoals
  /** Daily calorie target (estimate), 800..6000. */
  calorieTargetKcal?: number
  onboardingStep?: number
  onboardingCompleted?: boolean
  consent?: { healthData: boolean; at: string }
}

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)
/** Whole number from 0 to 100000 (bunny progress counts), otherwise undefined. */
const count = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100_000 ? v : undefined
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined)
const strs = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : undefined
const iso = (v: unknown): string | undefined => (typeof v === 'string' && ISO_DATE.test(v) ? v : undefined)
const hhmm = (v: unknown): string | undefined => (typeof v === 'string' && HHMM.test(v) ? v : undefined)

function parseNotifications(v: unknown): NotificationPrefs | undefined {
  if (!isObj(v)) return undefined
  const out = { hidePreviews: bool(v.hidePreviews) ?? true } as NotificationPrefs
  for (const k of NOTIFICATION_KEYS) out[k] = bool(v[k]) ?? false
  out.quietStart = hhmm(v.quietStart)
  out.quietEnd = hhmm(v.quietEnd)
  return out
}

function parseReminders(v: unknown): WaterReminders | undefined {
  if (!isObj(v)) return undefined
  const every = num(v.everyMin)
  const from = hhmm(v.from)
  const to = hhmm(v.to)
  if (typeof v.enabled !== 'boolean' || every === undefined || !Number.isInteger(every) || every < 30 || every > 240 || !from || !to) return undefined
  return { enabled: v.enabled, everyMin: every, from, to }
}

const intIn = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : undefined
function parseBedtimeReminder(v: unknown): BedtimeReminder | undefined {
  if (!isObj(v)) return undefined
  const time = hhmm(v.time)
  const before = intIn(v.minutesBefore, 0, 120)
  if (typeof v.enabled !== 'boolean' || !time || before === undefined) return undefined
  return { enabled: v.enabled, time, minutesBefore: before }
}
function parseActivityGoals(v: unknown): ActivityGoals | undefined {
  if (!isObj(v)) return undefined
  const stepsPerDay = intIn(v.stepsPerDay, 1000, 50000)
  const activeMinPerWeek = intIn(v.activeMinPerWeek, 30, 1500)
  const workoutsPerWeek = intIn(v.workoutsPerWeek, 0, 21)
  if (stepsPerDay === undefined || activeMinPerWeek === undefined || workoutsPerWeek === undefined) return undefined
  return { stepsPerDay, activeMinPerWeek, workoutsPerWeek }
}
export function parseProfile(raw: unknown): BloomlyProfile {
  const p = isObj(raw) ? raw : {}
  const level = ACTIVITY_LEVELS.find((l) => l === p.activityLevel)
  const consent = isObj(p.consent) && typeof p.consent.healthData === 'boolean'
    ? { healthData: p.consent.healthData, at: str(p.consent.at) ?? '' }
    : undefined
  return {
    goals: strs(p.goals) ?? [],
    age: num(p.age),
    sex: isSex(p.sex) ? p.sex : undefined,
    heightCm: num(p.heightCm),
    weightKg: num(p.weightKg),
    conditions: strs(p.conditions),
    allergies: strs(p.allergies),
    medicines: strs(p.medicines),
    structuredMedicines: bool(p.structuredMedicines),
    lastPeriodStart: iso(p.lastPeriodStart),
    lastPeriodEnd: iso(p.lastPeriodEnd),
    cycleLength: num(p.cycleLength),
    periodLength: num(p.periodLength),
    irregularCycles: bool(p.irregularCycles),
    useLoggedCycleAverage: bool(p.useLoggedCycleAverage),
    wakeTime: hhmm(p.wakeTime),
    bedTime: hhmm(p.bedTime),
    activityLevel: level,
    notifications: parseNotifications(p.notifications),
    bunnyName: str(p.bunnyName),
    bunnyOutfit: str(p.bunnyOutfit),
    bunnyAccessory: str(p.bunnyAccessory),
    bunnyBackground: str(p.bunnyBackground),
    bunnyBow: str(p.bunnyBow),
    bunnyHat: str(p.bunnyHat),
    bunnyUnlocked: strs(p.bunnyUnlocked),
    bunnyActiveDays: count(p.bunnyActiveDays),
    bunnyLastActiveDay: iso(p.bunnyLastActiveDay),
    bunnyCountedThrough: iso(p.bunnyCountedThrough),
    bunnyWaterGoalDays: count(p.bunnyWaterGoalDays),
    bunnyMealsLogged: count(p.bunnyMealsLogged),
    bunnyPeriodDaysLogged: count(p.bunnyPeriodDaysLogged),
    waterGoalMl: num(p.waterGoalMl),
    waterReminders: parseReminders(p.waterReminders),
    sleepGoalMin: intIn(p.sleepGoalMin, 240, 720),
    bedtimeReminder: parseBedtimeReminder(p.bedtimeReminder),
    activityGoals: parseActivityGoals(p.activityGoals),
    calorieTargetKcal: num(p.calorieTargetKcal),
    onboardingStep: num(p.onboardingStep),
    onboardingCompleted: bool(p.onboardingCompleted),
    consent,
  }
}

export const DEFAULT_BUNNY_NAME = 'Bloom'

/** Hero reminder chosen from the user's goals (first matching goal wins). Never mentions doses. */
export function heroReminder(p: BloomlyProfile, waterGoalMl: number): string {
  for (const g of p.goals) {
    if (g === 'Hydration') return `A glass of water now keeps you on the way to your ${waterGoalMl.toLocaleString()} ml goal today.`
    if (g === 'PCOS care' && p.sex !== 'male') return 'Spearmint tea and a gentle walk are soothing choices many people with PCOS enjoy today.'
    if (g === 'Better sleep') return p.bedTime ? `Try winding down around ${p.bedTime} tonight so bedtime feels calm.` : 'A calm wind-down tonight can help you sleep better.'
    if (g === 'Mindful eating') return 'Take a slow breath before your next meal and notice how it tastes.'
    if (g === 'Move more') return 'A short stretch or walk is a lovely way to move today.'
    if (g === 'Mental wellness') return 'Take two quiet minutes for yourself today. You deserve it.'
    if (g === 'Medicine routine') return 'Check in on your routine today and follow your doctor’s advice.'
    if (g === 'Stay organised') return 'Pick one small task to finish today and tick it off.'
  }
  return 'A few deep breaths and a glass of water can reset your day.'
}

export function initials(name: string | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}
