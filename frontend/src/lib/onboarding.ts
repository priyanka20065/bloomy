import { validateBunnyName } from './bunny/name'
import { CONDITION_OPTIONS } from './conditions'
import { parseISO, todayISO } from './dates'
import { cycleFeaturesEnabled, pcosAvailable, type Sex } from './sex'
import {
  DEFAULT_BUNNY_NAME,
  HHMM,
  ISO_DATE,
  NOTIFICATION_KEYS,
  type ActivityLevel,
  type BloomlyProfile,
  type NotificationPrefs,
} from './profile'

export const TOTAL_STEPS = 10
/** Steps the user may skip. Steps 2 and 3 need an answer; 1 and 10 are intro/summary. */
export const OPTIONAL_STEPS = [4, 5, 6, 7, 8, 9]

export const GOALS = [
  'Cycle health',
  'PCOS care',
  'Liver-friendly lifestyle',
  'Better sleep',
  'Hydration',
  'Mindful eating',
  'Move more',
  'Mental wellness',
  'Medicine routine',
  'Stay organised',
]
/** Goal chips that only make sense with cycle features; hidden for male. */
export const CYCLE_GOALS = ['Cycle health', 'PCOS care']

/** Goal chips offered for a sex; the cycle and PCOS goals are left out for male. */
export const goalChoices = (sex: string | undefined): string[] =>
  cycleFeaturesEnabled({ sex }) ? GOALS : GOALS.filter((g) => !CYCLE_GOALS.includes(g))

/** Remove the cycle and PCOS goals from a goal list when the sex is male. */
export const goalsForSex = (list: string[], sex: string | undefined): string[] =>
  cycleFeaturesEnabled({ sex }) ? list : list.filter((g) => !CYCLE_GOALS.includes(g))

export const CONDITIONS = [...CONDITION_OPTIONS.map((o) => o.label), 'None', 'Other']
const PCOS_LABEL = CONDITION_OPTIONS.find((o) => o.id === 'pcos')?.label ?? 'PCOS'

/** Condition chips offered for a sex; PCOS is left out for male. */
export const conditionChoices = (sex: string | undefined): string[] =>
  pcosAvailable({ sex }) ? CONDITIONS : CONDITIONS.filter((c) => c !== PCOS_LABEL)

/** Remove PCOS from a condition list when the sex is male. */
export const conditionsForSex = (list: string[], sex: string | undefined): string[] =>
  pcosAvailable({ sex }) ? list : list.filter((c) => c !== PCOS_LABEL)

/** Next/previous step to open, skipping the cycle step (6) for male. */
export function nextStep(step: number, sex: string | undefined): number {
  return step + 1 === CYCLE_STEP && !cycleFeaturesEnabled({ sex }) ? step + 2 : step + 1
}
export function prevStep(step: number, sex: string | undefined): number {
  return step - 1 === CYCLE_STEP && !cycleFeaturesEnabled({ sex }) ? step - 2 : step - 1
}
const CYCLE_STEP = 6
export const OUTFITS = ['none', 'bow', 'flower crown', 'hoodie']
export const ACCESSORIES = ['none', 'glasses', 'scarf', 'heart badge']
export const BACKGROUNDS = ['garden', 'clouds', 'night sky', 'blossom']
export const NOTIFICATION_LABELS: Record<(typeof NOTIFICATION_KEYS)[number], string> = {
  water: 'Water',
  meals: 'Meals',
  period: 'Period and cycle',
  medicines: 'Medicines',
  tasks: 'Tasks',
  sleep: 'Sleep',
  mood: 'Mood check-in',
  selfCare: 'Self-care',
}

export interface Draft {
  bunnyName: string
  goals: string[]
  age: string
  sex: Sex | ''
  heightCm: string
  weightKg: string
  consent: boolean
  conditions: string[]
  otherCondition: string
  allergies: string[]
  medicines: string[]
  lastPeriodStart: string
  lastPeriodEnd: string
  cycleLength: number
  periodLength: number
  irregularCycles: boolean
  cycleUnsure: boolean
  wakeTime: string
  bedTime: string
  activityLevel: ActivityLevel | ''
  waterGoalMl: number
  notifications: NotificationPrefs
  bunnyOutfit: string
  bunnyAccessory: string
  bunnyBackground: string
}

export type Errors = Partial<Record<keyof Draft, string>>

const defaultNotifications = (): NotificationPrefs => ({
  water: true,
  meals: true,
  period: true,
  medicines: false,
  tasks: false,
  sleep: true,
  mood: false,
  selfCare: false,
  quietStart: '22:00',
  quietEnd: '07:00',
  hidePreviews: true,
})

const s = (n: number | undefined) => (n === undefined ? '' : String(n))

export function draftFromProfile(p: BloomlyProfile): Draft {
  const known = p.conditions?.filter((c) => CONDITIONS.includes(c) && c !== 'Other') ?? []
  const other = p.conditions?.filter((c) => !CONDITIONS.includes(c))[0] ?? ''
  return {
    bunnyName: p.bunnyName ?? DEFAULT_BUNNY_NAME,
    goals: goalsForSex(p.goals, p.sex),
    age: s(p.age),
    sex: p.sex ?? '',
    heightCm: s(p.heightCm),
    weightKg: s(p.weightKg),
    consent: p.consent?.healthData ?? false,
    conditions: conditionsForSex(other ? [...known, 'Other'] : known, p.sex),
    otherCondition: other,
    allergies: p.allergies ?? [],
    medicines: p.medicines ?? [],
    lastPeriodStart: p.lastPeriodStart ?? '',
    lastPeriodEnd: p.lastPeriodEnd ?? '',
    cycleLength: p.cycleLength ?? 28,
    periodLength: p.periodLength ?? 5,
    irregularCycles: p.irregularCycles ?? false,
    cycleUnsure: false,
    wakeTime: p.wakeTime ?? '07:00',
    bedTime: p.bedTime ?? '23:00',
    activityLevel: p.activityLevel ?? '',
    waterGoalMl: p.waterGoalMl ?? 2200,
    notifications: p.notifications ?? defaultNotifications(),
    bunnyOutfit: p.bunnyOutfit ?? 'none',
    bunnyAccessory: p.bunnyAccessory ?? 'none',
    bunnyBackground: p.bunnyBackground ?? 'garden',
  }
}

/** Empty string is allowed (optional). Otherwise must be a number within [min, max]. */
function numberIssue(raw: string, label: string, min: number, max: number, integer = false): string | undefined {
  if (raw.trim() === '') return undefined
  const n = Number(raw)
  if (!Number.isFinite(n)) return `${label} should be a number.`
  if (integer && !Number.isInteger(n)) return `${label} should be a whole number.`
  if (n < min || n > max) return `${label} should be between ${min} and ${max}.`
}

function dateIssue(v: string, label: string, today: string): string | undefined {
  if (!v) return undefined
  if (!ISO_DATE.test(v) || Number.isNaN(parseISO(v).getTime())) return `Please pick a valid date for ${label}.`
  if (v > today) return `${label} can't be in the future.`
}

const timeIssue = (v: string | undefined, label: string) =>
  v && !HHMM.test(v) ? `${label} should look like 07:30.` : undefined

export function validateStep(step: number, d: Draft, today: string = todayISO()): Errors {
  const e: Errors = {}
  const set = (k: keyof Draft, msg: string | undefined) => {
    if (msg) e[k] = msg
  }
  switch (step) {
    case 2: {
      const r = validateBunnyName(d.bunnyName)
      if (!r.ok) e.bunnyName = r.error
      break
    }
    case 3:
      if (goalsForSex(d.goals, d.sex).length === 0) e.goals = 'Pick at least one goal so Bloomly can tailor your days.'
      break
    case 4:
      set('age', numberIssue(d.age, 'Age', 10, 120, true))
      set('heightCm', numberIssue(d.heightCm, 'Height', 50, 260))
      set('weightKg', numberIssue(d.weightKg, 'Weight', 20, 400))
      break
    case 5:
      if (d.consent && d.conditions.includes('Other') && d.otherCondition.trim().length > 60)
        e.otherCondition = 'Keep this to 60 characters or fewer.'
      break
    case 6:
      if (d.cycleUnsure) break
      set('lastPeriodStart', dateIssue(d.lastPeriodStart, 'The start date', today))
      set('lastPeriodEnd', dateIssue(d.lastPeriodEnd, 'The end date', today))
      if (!e.lastPeriodEnd && d.lastPeriodEnd && d.lastPeriodStart && d.lastPeriodEnd < d.lastPeriodStart)
        e.lastPeriodEnd = 'The end date should be on or after the start date.'
      if (!e.lastPeriodEnd && d.lastPeriodEnd && !d.lastPeriodStart) e.lastPeriodStart = 'Add the start date too.'
      if (!Number.isInteger(d.cycleLength) || d.cycleLength < 15 || d.cycleLength > 60)
        e.cycleLength = 'Cycle length should be between 15 and 60 days.'
      if (!Number.isInteger(d.periodLength) || d.periodLength < 1 || d.periodLength > 15)
        e.periodLength = 'Period length should be between 1 and 15 days.'
      break
    case 7:
      set('wakeTime', timeIssue(d.wakeTime, 'Wake-up time'))
      set('bedTime', timeIssue(d.bedTime, 'Bedtime'))
      if (!Number.isInteger(d.waterGoalMl) || d.waterGoalMl < 500 || d.waterGoalMl > 6000)
        e.waterGoalMl = 'Water goal should be between 500 and 6000 ml.'
      break
    case 8:
      set('notifications', timeIssue(d.notifications.quietStart, 'Quiet hours start') ?? timeIssue(d.notifications.quietEnd, 'Quiet hours end'))
      break
  }
  return e
}

const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v))

/** Profile fields saved when Continue is pressed on `step`. Cleared optional fields become null (removed server-side). */
export function payloadForStep(step: number, d: Draft, now: Date = new Date()): Record<string, unknown> {
  switch (step) {
    case 2:
      return { bunnyName: d.bunnyName.trim() }
    case 3:
      return { goals: goalsForSex(d.goals, d.sex), sex: d.sex || null }
    case 4:
      return { age: numOrNull(d.age), heightCm: numOrNull(d.heightCm), weightKg: numOrNull(d.weightKg) }
    case 5: {
      if (!d.consent) return { consent: { healthData: false, at: now.toISOString() }, conditions: null, allergies: null, medicines: null }
      const conditions = conditionsForSex(d.conditions, d.sex).filter((c) => c !== 'Other')
      const other = d.otherCondition.trim()
      if (d.conditions.includes('Other') && other) conditions.push(other)
      return {
        consent: { healthData: true, at: now.toISOString() },
        conditions,
        allergies: d.allergies,
        medicines: d.medicines,
      }
    }
    case 6:
      if (d.cycleUnsure) return { lastPeriodStart: null, lastPeriodEnd: null, cycleLength: null, periodLength: null, irregularCycles: d.irregularCycles }
      return {
        lastPeriodStart: d.lastPeriodStart || null,
        lastPeriodEnd: d.lastPeriodEnd || null,
        cycleLength: d.cycleLength,
        periodLength: d.periodLength,
        irregularCycles: d.irregularCycles,
      }
    case 7:
      return { wakeTime: d.wakeTime || null, bedTime: d.bedTime || null, activityLevel: d.activityLevel || null, waterGoalMl: d.waterGoalMl }
    case 8:
      return { notifications: d.notifications }
    case 9:
      return { bunnyOutfit: d.bunnyOutfit, bunnyAccessory: d.bunnyAccessory, bunnyBackground: d.bunnyBackground }
    default:
      return {}
  }
}

/** Step to open: `?step=` wins, then the saved step, clamped to 1..TOTAL_STEPS. */
export function startStep(queryStep: string | null, saved: number | undefined): number {
  const q = Number(queryStep)
  const raw = queryStep !== null && Number.isInteger(q) ? q : saved ?? 1
  return Math.min(TOTAL_STEPS, Math.max(1, Math.floor(raw)))
}
