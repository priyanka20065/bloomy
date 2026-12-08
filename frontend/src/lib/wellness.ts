/**
 * Pure logic for the PCOS and Fatty Liver hubs: daily wellness check-ins, weekly and monthly summaries,
 * streaks, plain-wording insights, recommendations, lab history and appointments.
 * Nothing here diagnoses. Insights only describe patterns in the person's own entries and only appear
 * when there are enough days to support them.
 */
import { addDays, parseISO, toISO } from './dates'
import { ISO_DATE } from './profile'

/** Hubs that share the daily wellness_log record (one per date). The first two predate condition hubs. */
export type Hub = 'pcos' | 'liver' | NewHub
/** Condition hubs added later. Their check-ins carry data.hub and may only use the fields the backend allows. */
export const NEW_HUBS = ['thyroid', 'diabetes', 'anaemia', 'bp', 'migraine'] as const
export type NewHub = (typeof NEW_HUBS)[number]
export const isNewHub = (h: unknown): h is NewHub => (NEW_HUBS as readonly unknown[]).includes(h)
const ALL_HUBS: readonly string[] = ['pcos', 'liver', ...NEW_HUBS]

/** Symptom ids per new hub. Mirrors the backend (ConditionHubRules.SYMPTOMS). */
export const HUB_SYMPTOM_IDS: Record<NewHub, readonly string[]> = {
  thyroid: ['fatigue', 'cold_sensitivity', 'heat_sensitivity', 'hair_thinning', 'dry_skin', 'weight_change', 'palpitations', 'constipation', 'brain_fog', 'low_mood'],
  diabetes: ['thirst', 'frequent_urination', 'fatigue', 'blurred_vision', 'hunger', 'numbness_tingling', 'slow_healing', 'dizziness'],
  anaemia: ['fatigue', 'dizziness', 'pale_skin', 'shortness_of_breath', 'cold_hands_feet', 'headache', 'brittle_nails', 'fast_heartbeat'],
  bp: ['headache', 'dizziness', 'blurred_vision', 'chest_discomfort', 'shortness_of_breath', 'nosebleed', 'fatigue', 'palpitations'],
  migraine: ['aura', 'nausea', 'light_sensitivity', 'sound_sensitivity', 'neck_tension', 'dizziness', 'fatigue', 'visual_disturbance'],
}
export const MAX_SYMPTOMS = 20

export const METRICS = [
  'energy',
  'sleepHours',
  'sleepQuality',
  'acne',
  'hairFall',
  'skin',
  'bloating',
  'exerciseMin',
  'steps',
  'veg',
  'sugaryDrinks',
  'friedMeals',
  'alcoholUnits',
  'glucose_mg_dl',
  'systolic',
  'diastolic',
  'headache_level',
] as const
export type Metric = (typeof METRICS)[number]

export interface MetricInfo {
  label: string
  unit: string
  min: number
  max: number
  integer: boolean
}

/** Ranges mirror the backend (RecordRules.wellnessLog). */
export const METRIC_INFO: Record<Metric, MetricInfo> = {
  energy: { label: 'Energy', unit: '/5', min: 1, max: 5, integer: true },
  sleepHours: { label: 'Sleep', unit: 'h', min: 0, max: 24, integer: false },
  sleepQuality: { label: 'Sleep quality', unit: '/5', min: 1, max: 5, integer: true },
  acne: { label: 'Acne', unit: '/3', min: 0, max: 3, integer: true },
  hairFall: { label: 'Hair fall', unit: '/3', min: 0, max: 3, integer: true },
  skin: { label: 'Skin changes', unit: '/3', min: 0, max: 3, integer: true },
  bloating: { label: 'Bloating', unit: '/3', min: 0, max: 3, integer: true },
  exerciseMin: { label: 'Exercise', unit: 'min', min: 0, max: 600, integer: false },
  steps: { label: 'Steps', unit: 'steps', min: 0, max: 100000, integer: true },
  veg: { label: 'Vegetable servings', unit: '', min: 0, max: 20, integer: false },
  sugaryDrinks: { label: 'Sugary drinks', unit: '', min: 0, max: 20, integer: false },
  friedMeals: { label: 'Fried meals', unit: '', min: 0, max: 10, integer: false },
  alcoholUnits: { label: 'Alcohol units', unit: '', min: 0, max: 50, integer: false },
  // Hand-entered readings of the condition hubs. Stored and shown as entered, never interpreted.
  glucose_mg_dl: { label: 'Glucose reading', unit: 'mg/dL', min: 20, max: 600, integer: false },
  systolic: { label: 'Systolic', unit: 'mmHg', min: 60, max: 260, integer: true },
  diastolic: { label: 'Diastolic', unit: 'mmHg', min: 30, max: 160, integer: true },
  headache_level: { label: 'Headache level', unit: '/10', min: 0, max: 10, integer: true },
}

/** Readings that must be whole numbers on the backend. */
const WHOLE_READINGS: readonly Metric[] = ['systolic', 'diastolic', 'headache_level']

export const NUTRITION_KEYS = ['veg', 'sugaryDrinks', 'friedMeals', 'alcoholUnits'] as const
export type NutritionKey = (typeof NUTRITION_KEYS)[number]

export const HUB_METRICS: Record<Hub, Metric[]> = {
  pcos: ['energy', 'sleepHours', 'acne', 'hairFall', 'skin', 'bloating', 'exerciseMin', 'veg', 'sugaryDrinks'],
  liver: ['steps', 'exerciseMin', 'sleepHours', 'veg', 'sugaryDrinks', 'friedMeals', 'alcoholUnits', 'energy'],
  // Glucose and blood pressure readings are listed as entered, not averaged, so they are not here.
  thyroid: ['energy', 'sleepHours', 'sleepQuality', 'exerciseMin'],
  diabetes: ['energy', 'sleepHours', 'exerciseMin', 'steps'],
  anaemia: ['energy', 'sleepHours', 'sleepQuality', 'exerciseMin'],
  bp: ['energy', 'sleepHours', 'sleepQuality', 'steps'],
  migraine: ['headache_level', 'sleepHours', 'sleepQuality', 'energy'],
}

export const MOODS = [
  { id: 'happy', label: 'Happy' },
  { id: 'calm', label: 'Calm' },
  { id: 'okay', label: 'Okay' },
  { id: 'tired', label: 'Tired' },
  { id: 'anxious', label: 'Anxious' },
  { id: 'sad', label: 'Sad' },
  { id: 'irritable', label: 'Irritable' },
] as const
export const moodLabel = (id: string | undefined): string => MOODS.find((m) => m.id === id)?.label ?? ''

export interface WellnessData extends Record<string, unknown> {
  /** Set on check-ins saved from a condition hub. Absent on older pcos/liver check-ins. */
  hub?: Hub
  symptoms?: string[]
  glucose_mg_dl?: number
  systolic?: number
  diastolic?: number
  headache_level?: number
  energy?: number
  sleepHours?: number
  sleepQuality?: number
  mood?: string
  acne?: number
  hairFall?: number
  skin?: number
  bloating?: number
  exerciseMin?: number
  steps?: number
  nutrition?: Partial<Record<NutritionKey, number>>
  notes?: string
}
export interface WellnessEntry extends WellnessData {
  date: string
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** The number stored for `m`, or undefined when absent or outside the allowed range. */
export function metricValue(e: WellnessData, m: Metric): number | undefined {
  const v = (NUTRITION_KEYS as readonly string[]).includes(m) ? e.nutrition?.[m as NutritionKey] : (e as Record<string, unknown>)[m]
  const { min, max } = METRIC_INFO[m]
  if (!isNum(v) || v < min || v > max) return undefined
  return WHOLE_READINGS.includes(m) && !Number.isInteger(v) ? undefined : v
}

/** Keeps only valid values, so a record edited elsewhere can never break the page. */
export function cleanWellness(d: WellnessData): WellnessData {
  const out: WellnessData = {}
  for (const m of METRICS) {
    const v = metricValue(d, m)
    if (v === undefined) continue
    if ((NUTRITION_KEYS as readonly string[]).includes(m)) (out.nutrition ??= {})[m as NutritionKey] = v
    else (out as Record<string, unknown>)[m] = v
  }
  if (typeof d.mood === 'string' && MOODS.some((x) => x.id === d.mood)) out.mood = d.mood
  if (typeof d.notes === 'string' && d.notes.trim()) out.notes = d.notes.trim().slice(0, 2000)
  // Condition hub tag and symptoms. Symptoms only survive when they belong to the tagged hub, as the backend requires.
  if (typeof d.hub === 'string' && ALL_HUBS.includes(d.hub)) out.hub = d.hub as Hub
  if (isNewHub(out.hub) && Array.isArray(d.symptoms)) {
    const known = HUB_SYMPTOM_IDS[out.hub]
    const ids = [...new Set(d.symptoms.filter((s): s is string => typeof s === 'string' && known.includes(s)))].slice(0, MAX_SYMPTOMS)
    if (ids.length) out.symptoms = ids
  }
  return out
}

/** True when nothing a person entered is left. The hub tag alone does not count as an answer. */
export const isEmptyWellness = (d: WellnessData): boolean => Object.keys(cleanWellness(d)).every((k) => k === 'hub')

/** One entry per valid date; the last one in the list wins. */
export function byDate(entries: WellnessEntry[]): Map<string, WellnessEntry> {
  const map = new Map<string, WellnessEntry>()
  for (const e of entries) if (ISO_DATE.test(e.date)) map.set(e.date, e)
  return map
}

/** `n` consecutive days ending on `end` (inclusive), oldest first. */
export function windowDays(end: string, n: number): string[] {
  const e = parseISO(end)
  return Array.from({ length: Math.max(0, n) }, (_, i) => toISO(addDays(e, i - (n - 1))))
}

export interface Stat {
  avg: number | null
  /** Days that had a value. */
  count: number
}
export interface PeriodStats {
  loggedDays: number
  stats: Record<Metric, Stat>
}
export interface WeeklySummary {
  current: PeriodStats
  previous: PeriodStats
}

function statsFor(map: Map<string, WellnessEntry>, days: string[]): PeriodStats {
  const stats = {} as Record<Metric, Stat>
  for (const m of METRICS) {
    const vals: number[] = []
    for (const d of days) {
      const e = map.get(d)
      const v = e ? metricValue(e, m) : undefined
      if (v !== undefined) vals.push(v)
    }
    stats[m] = { avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, count: vals.length }
  }
  return { loggedDays: days.filter((d) => map.has(d) && !isEmptyWellness(map.get(d)!)).length, stats }
}

/** Last 7 days (ending today) against the 7 days before. */
export function weeklySummary(entries: WellnessEntry[], today: string): WeeklySummary {
  const map = byDate(entries)
  return {
    current: statsFor(map, windowDays(today, 7)),
    previous: statsFor(map, windowDays(toISO(addDays(parseISO(today), -7)), 7)),
  }
}

export interface TrendPoint {
  start: string
  end: string
  avg: number | null
  count: number
}

/** Per-week averages of one metric over `weeks` consecutive 7-day buckets, the last one ending today. */
export function monthlyTrend(entries: WellnessEntry[], metric: Metric, today: string, weeks = 5): TrendPoint[] {
  const map = byDate(entries)
  const w = Math.min(5, Math.max(4, Math.round(weeks)))
  return Array.from({ length: w }, (_, i) => {
    const end = toISO(addDays(parseISO(today), -7 * (w - 1 - i)))
    const days = windowDays(end, 7)
    const s = statsFor(map, days).stats[metric]
    return { start: days[0], end, avg: s.avg, count: s.count }
  })
}

/** Consecutive days with a check-in. A missing today does not break a streak that ran up to yesterday. */
export function checkInStreak(entries: WellnessEntry[], today: string): number {
  const map = byDate(entries)
  const has = (d: string) => map.has(d) && !isEmptyWellness(map.get(d)!)
  let d = parseISO(today)
  if (!has(toISO(d))) d = addDays(d, -1)
  let n = 0
  while (has(toISO(d))) {
    n++
    d = addDays(d, -1)
  }
  return n
}

export const MIN_INSIGHT_DAYS = 4
export const INSIGHT_WINDOW_DAYS = 28
const MIN_DIFF = 0.5

export interface Insight {
  id: string
  text: string
}

const one = (n: number) => (Math.round(n * 10) / 10).toString()

/** Compares an outcome between days that satisfy `inGroup` and days that do not. Needs MIN_INSIGHT_DAYS in each group. */
function compare(
  map: Map<string, WellnessEntry>,
  days: string[],
  by: Metric,
  inGroup: (v: number) => boolean,
  outcome: Metric,
): { a: number; b: number; n: number } | null {
  const A: number[] = []
  const B: number[] = []
  for (const d of days) {
    const e = map.get(d)
    if (!e) continue
    const x = metricValue(e, by)
    const y = metricValue(e, outcome)
    if (x === undefined || y === undefined) continue
    ;(inGroup(x) ? A : B).push(y)
  }
  if (A.length < MIN_INSIGHT_DAYS || B.length < MIN_INSIGHT_DAYS) return null
  const mean = (l: number[]) => l.reduce((s, v) => s + v, 0) / l.length
  return { a: mean(A), b: mean(B), n: A.length + B.length }
}

/**
 * Pattern notes from the last 28 days. Each needs at least MIN_INSIGHT_DAYS days on both sides of the comparison
 * and a clear difference. Wording describes the entries, never a cause or a condition.
 */
export function insights(entries: WellnessEntry[], today: string): Insight[] {
  const map = byDate(entries)
  const days = windowDays(today, INSIGHT_WINDOW_DAYS)
  const out: Insight[] = []
  const moved = compare(map, days, 'exerciseMin', (v) => v >= 30, 'energy')
  if (moved && moved.a - moved.b >= MIN_DIFF) {
    out.push({
      id: 'move-energy',
      text: `You logged more energy on days you moved for 30+ minutes (about ${one(moved.a)} vs ${one(moved.b)} out of 5, across ${moved.n} days). This only describes your own entries.`,
    })
  }
  const slept = compare(map, days, 'sleepHours', (v) => v >= 7, 'energy')
  if (slept && slept.a - slept.b >= MIN_DIFF) {
    out.push({
      id: 'sleep-energy',
      text: `Your energy was higher after nights with 7+ hours of sleep (about ${one(slept.a)} vs ${one(slept.b)} out of 5, across ${slept.n} days).`,
    })
  }
  const sugar = compare(map, days, 'sugaryDrinks', (v) => v === 0, 'bloating')
  if (sugar && sugar.b - sugar.a >= MIN_DIFF) {
    out.push({
      id: 'sugar-bloating',
      text: `You logged less bloating on days without sugary drinks (about ${one(sugar.a)} vs ${one(sugar.b)} out of 3, across ${sugar.n} days).`,
    })
  }
  return out
}

/** Words that would turn a note into a medical claim. Used by tests on every generated text. */
export const DIAGNOSTIC_WORDS = /\b(diagnos\w*|cure[sd]?|curing|treat(s|ed|ing|ment)?|disease|disorder|prescri\w+|dose|dosage|you have)\b|\bmg\b(?!\/)/i

export interface Recommendation {
  id: string
  icon: string
  text: string
}

export interface RecommendationInput {
  hub: Hub
  weekly: WeeklySummary
  /** Average ml per day with water logged over the last 7 days, or null. */
  waterAvgMl: number | null
  waterGoalMl: number
}

/** Gentle, generic suggestions. Never medicines or doses. */
export function recommendations({ hub, weekly, waterAvgMl, waterGoalMl }: RecommendationInput): Recommendation[] {
  const out: Recommendation[] = []
  const s = weekly.current.stats
  if (weekly.current.loggedDays === 0) {
    out.push({ id: 'start', icon: 'edit_note', text: 'A quick check-in today is a nice way to start. A few taps are enough.' })
  }
  if (waterAvgMl !== null && waterAvgMl < waterGoalMl * 0.8) {
    out.push({ id: 'water', icon: 'water_drop', text: 'Your water has been below your goal lately. A glass with each meal is an easy way to add more.' })
  }
  if (s.exerciseMin.count >= 3 && (s.exerciseMin.avg ?? 0) < 20) {
    out.push({ id: 'walk', icon: 'directions_walk', text: 'Activity has been light this week. A gentle 10 to 15 minute walk after a meal is a kind place to start.' })
  }
  if (hub === 'liver' && s.steps.count >= 3 && (s.steps.avg ?? 0) < 5000) {
    out.push({ id: 'steps', icon: 'footprint', text: 'Your daily steps have been on the lower side. Adding a short walk each day can build up slowly.' })
  }
  if (s.sleepHours.count >= 3 && (s.sleepHours.avg ?? 8) < 7) {
    out.push({ id: 'sleep', icon: 'bedtime', text: 'Sleep has averaged under 7 hours this week. A calm wind-down routine and a steady bedtime may help.' })
  }
  if (s.sugaryDrinks.count >= 3 && (s.sugaryDrinks.avg ?? 0) >= 1) {
    out.push({ id: 'sugar', icon: 'local_cafe', text: 'You are logging sugary drinks most days. Swapping one for water or unsweetened tea is a small change.' })
  }
  if (s.veg.count >= 3 && (s.veg.avg ?? 5) < 3) {
    out.push({ id: 'veg', icon: 'nutrition', text: 'Vegetable servings have been low. Adding one extra serving to a meal you already eat is an easy step.' })
  }
  if (hub === 'liver' && s.alcoholUnits.count >= 1 && (s.alcoholUnits.avg ?? 0) > 0) {
    out.push({ id: 'alcohol', icon: 'info', text: 'You logged alcohol this week. Ask your doctor what is right for you.' })
  }
  if (out.length === 0) {
    out.push({ id: 'steady', icon: 'favorite', text: 'Your recent entries look steady. Keep doing what feels good, and bring questions to your next doctor visit.' })
  }
  return out
}

/* ---------- Lab results ---------- */

export interface LabTest {
  id: string
  label: string
  unit: string
  /** Typical lab range in `unit`. Ranges differ between labs, sex and age; shown only as a general reference. */
  low?: number
  high?: number
}

/** Same ids as the backend (RecordRules.LAB_TESTS). */
export const LAB_TESTS: LabTest[] = [
  { id: 'alt', label: 'ALT', unit: 'U/L', low: 7, high: 56 },
  { id: 'ast', label: 'AST', unit: 'U/L', low: 10, high: 40 },
  { id: 'ggt', label: 'GGT', unit: 'U/L', low: 9, high: 48 },
  { id: 'alp', label: 'ALP', unit: 'U/L', low: 44, high: 147 },
  { id: 'bilirubin', label: 'Bilirubin (total)', unit: 'mg/dL', low: 0.1, high: 1.2 },
  { id: 'albumin', label: 'Albumin', unit: 'g/dL', low: 3.5, high: 5 },
  { id: 'platelets', label: 'Platelets', unit: '10^3/uL', low: 150, high: 450 },
  { id: 'triglycerides', label: 'Triglycerides', unit: 'mg/dL', high: 150 },
  { id: 'hba1c', label: 'HbA1c', unit: '%', high: 5.7 },
  { id: 'fasting_glucose', label: 'Fasting glucose', unit: 'mg/dL', low: 70, high: 99 },
  { id: 'fibroscan_cap', label: 'FibroScan CAP', unit: 'dB/m' },
  { id: 'fibroscan_kpa', label: 'FibroScan stiffness', unit: 'kPa' },
]
export const labTest = (id: string): LabTest | undefined => LAB_TESTS.find((t) => t.id === id)

export const LAB_DISCLAIMER = 'Bloomly does not diagnose. Discuss results with your doctor.'

/** Reference text only when the unit matches the one the range is written in. */
export function typicalRange(testId: string, unit: string): string | null {
  const t = labTest(testId)
  if (!t || (t.low === undefined && t.high === undefined)) return null
  if (unit.trim().toLowerCase() !== t.unit.toLowerCase()) return null
  const r = t.low !== undefined && t.high !== undefined ? `${t.low} to ${t.high}` : `under ${t.high}`
  return `Typical lab range: ${r} ${t.unit}. Ranges differ between labs, so ask your doctor.`
}

export interface LabData extends Record<string, unknown> {
  test: string
  value: number
  unit: string
  labName?: string
  notes?: string
}
export interface LabEntry extends LabData {
  id: string
  date: string
}
export interface LabGroup {
  test: LabTest
  /** Oldest first. */
  entries: LabEntry[]
  latest: LabEntry
  previous: LabEntry | null
  /** latest minus previous, only when both use the same unit. */
  change: number | null
}

/** Groups results per known test, in the fixed test order. Unknown tests and bad numbers are skipped. */
export function groupLabs(labs: LabEntry[]): LabGroup[] {
  const groups: LabGroup[] = []
  for (const test of LAB_TESTS) {
    const entries = labs
      .filter((l) => l.test === test.id && isNum(l.value) && ISO_DATE.test(l.date))
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    if (entries.length === 0) continue
    const latest = entries[entries.length - 1]
    const previous = entries.length > 1 ? entries[entries.length - 2] : null
    const same = previous && previous.unit.trim().toLowerCase() === latest.unit.trim().toLowerCase()
    groups.push({ test, entries, latest, previous, change: previous && same ? latest.value - previous.value : null })
  }
  return groups
}

/* ---------- Weight ---------- */

export interface WeightEntry {
  id: string
  date: string
  kg: number
}
export interface WeightSummary {
  latest: WeightEntry
  /** Change since the earliest entry in the list. */
  change: number
  /** Oldest first. */
  points: WeightEntry[]
}
export function weightSummary(list: WeightEntry[]): WeightSummary | null {
  const points = list.filter((w) => isNum(w.kg) && ISO_DATE.test(w.date)).sort((a, b) => a.date.localeCompare(b.date))
  if (points.length === 0) return null
  const latest = points[points.length - 1]
  return { latest, change: latest.kg - points[0].kg, points }
}

/* ---------- Appointments ---------- */

export interface AppointmentData extends Record<string, unknown> {
  time?: string
  doctor: string
  place?: string
  reason?: string
  hub?: Hub | 'general'
  done?: boolean
}
export interface AppointmentEntry extends AppointmentData {
  id: string
  date: string
}

/** Upcoming: today or later and not done, soonest first. Past: everything else, newest first. */
export function splitAppointments(list: AppointmentEntry[], today: string): { upcoming: AppointmentEntry[]; past: AppointmentEntry[] } {
  const key = (a: AppointmentEntry) => `${a.date} ${a.time ?? ''}`
  const upcoming = list.filter((a) => a.date >= today && !a.done).sort((a, b) => key(a).localeCompare(key(b)))
  const past = list.filter((a) => !(a.date >= today && !a.done)).sort((a, b) => key(b).localeCompare(key(a)))
  return { upcoming, past }
}

/** Appointments tied to this hub or not tied to any hub. */
export const forHub = (list: AppointmentEntry[], hub: Hub): AppointmentEntry[] =>
  list.filter((a) => !a.hub || a.hub === 'general' || a.hub === hub)
