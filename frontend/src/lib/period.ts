/**
 * Period Tracker logic: pure functions, no I/O. Every future date here (next period, ovulation, fertile window,
 * PMS) is a statistical estimate from logged history. Nothing here is medical advice or a guarantee.
 */
import { addDays, daysBetween, parseISO, toISO } from './dates'
import { ovulationDayFor } from './cycle'

export const FLOWS = ['none', 'spotting', 'light', 'medium', 'heavy'] as const
export type Flow = (typeof FLOWS)[number]
export const FLOW_LABEL: Record<Flow, string> = { none: 'None', spotting: 'Spotting', light: 'Light', medium: 'Medium', heavy: 'Heavy' }

/** Ids must match backend RecordRules.SYMPTOMS. */
export const SYMPTOM_OPTIONS = [
  { id: 'cramps', label: 'Cramps', icon: 'healing' },
  { id: 'bloating', label: 'Bloating', icon: 'spa' },
  { id: 'headache', label: 'Headaches', icon: 'psychiatry' },
  { id: 'acne', label: 'Acne', icon: 'face' },
  { id: 'breast_tenderness', label: 'Breast tenderness', icon: 'favorite' },
  { id: 'mood_changes', label: 'Mood changes', icon: 'sentiment_neutral' },
  { id: 'fatigue', label: 'Fatigue', icon: 'bedtime' },
  { id: 'backache', label: 'Backache', icon: 'accessibility_new' },
  { id: 'nausea', label: 'Nausea', icon: 'sick' },
  { id: 'cravings', label: 'Cravings', icon: 'cookie' },
  { id: 'insomnia', label: 'Trouble sleeping', icon: 'dark_mode' },
] as const
/** The one shared symptom list (id + label + icon). Phase 6B's Voice Diary reuses it. */
export const SYMPTOMS = SYMPTOM_OPTIONS
export const SYMPTOM_IDS: string[] = SYMPTOM_OPTIONS.map((s) => s.id)
export const symptomLabel = (id: string): string => SYMPTOM_OPTIONS.find((s) => s.id === id)?.label ?? id

export interface PeriodData {
  start: string
  end?: string
}
export interface CycleLogData {
  flow: Flow
  symptoms: string[]
  other?: string
  notes?: string
  mood?: string
}
export interface CycleLogEntry extends CycleLogData {
  date: string
}

export const MIN_CYCLE = 15
export const MAX_CYCLE = 60
export const NORMAL_CYCLE_MIN = 21
export const NORMAL_CYCLE_MAX = 35
export const IRREGULAR_VARIATION_DAYS = 7
export const PMS_DAYS = 5
export const MAX_PERIOD_SPAN = 15
const DAY_GUARD = 3650

export const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))
const avg = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length
export const average = (xs: number[]): number | null => (xs.length ? avg(xs) : null)
const isISO = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
const dayDiff = (a: string, b: string): number => daysBetween(parseISO(a), parseISO(b))
const plus = (iso: string, n: number): string => toISO(addDays(parseISO(iso), n))

/** Sorted ascending, one entry per start date, malformed or inverted entries dropped. */
export function normalizePeriods(list: PeriodData[]): PeriodData[] {
  const byStart = new Map<string, PeriodData>()
  for (const p of list) {
    if (!isISO(p?.start)) continue
    const end = isISO(p.end) && dayDiff(p.start, p.end) >= 0 && dayDiff(p.start, p.end) < MAX_PERIOD_SPAN ? p.end : undefined
    const prev = byStart.get(p.start)
    if (!prev || (end && !prev.end)) byStart.set(p.start, { start: p.start, ...(end ? { end } : {}) })
  }
  return [...byStart.values()].sort((a, b) => a.start.localeCompare(b.start))
}

/**
 * Logged periods plus the onboarding/profile period when it is not already a logged one,
 * so a user who only filled in the onboarding step still has a starting point.
 */
export function withProfilePeriod(periods: PeriodData[], lastStart?: string, lastEnd?: string): PeriodData[] {
  if (!lastStart) return normalizePeriods(periods)
  return normalizePeriods([...periods, { start: lastStart, ...(lastEnd ? { end: lastEnd } : {}) }])
}

export interface CycleSpan {
  start: string
  next: string
  length: number
}
/**
 * Completed cycles: the gap between consecutive period starts. Gaps outside 15..60 days are treated as
 * a missed log (not a real cycle) and left out, so one forgotten month cannot skew the averages.
 */
export function completedCycles(periods: PeriodData[]): CycleSpan[] {
  const ps = normalizePeriods(periods)
  const out: CycleSpan[] = []
  for (let i = 1; i < ps.length; i++) {
    const length = dayDiff(ps[i - 1].start, ps[i].start)
    if (length >= MIN_CYCLE && length <= MAX_CYCLE) out.push({ start: ps[i - 1].start, next: ps[i].start, length })
  }
  return out
}

/** Inclusive length in days of a period with a known end. */
export const periodLengthOf = (p: PeriodData): number | null => (p.end ? dayDiff(p.start, p.end) + 1 : null)

export interface Irregularity {
  irregular: boolean
  /** Longest minus shortest cycle, in days (0 with fewer than 2 cycles). */
  variation: number
  outsideRange: number
  /** True only for a large pattern; used to word the optional "consider asking a doctor" note. */
  large: boolean
  reasons: string[]
}
export function irregularity(lengths: number[]): Irregularity {
  const variation = lengths.length >= 2 ? Math.max(...lengths) - Math.min(...lengths) : 0
  const outsideRange = lengths.filter((l) => l < NORMAL_CYCLE_MIN || l > NORMAL_CYCLE_MAX).length
  const reasons: string[] = []
  if (variation > IRREGULAR_VARIATION_DAYS) reasons.push(`Your cycle lengths varied by ${variation} days.`)
  if (outsideRange > 0) {
    reasons.push(`${outsideRange} of ${lengths.length} logged ${lengths.length === 1 ? 'cycle was' : 'cycles were'} shorter than ${NORMAL_CYCLE_MIN} or longer than ${NORMAL_CYCLE_MAX} days.`)
  }
  return {
    irregular: variation > IRREGULAR_VARIATION_DAYS || outsideRange > 0,
    variation,
    outsideRange,
    large: variation > 2 * IRREGULAR_VARIATION_DAYS || outsideRange >= 2,
    reasons,
  }
}

export interface MonthSummary {
  /** YYYY-MM */
  month: string
  periodDays: number
  loggedDays: number
  symptomDays: number
  /** Length of the cycle that started in this month, when it has ended. */
  cycleLength: number | null
}

export interface Analytics {
  periodCount: number
  cycles: CycleSpan[]
  avgCycle: number | null
  avgPeriod: number | null
  minCycle: number | null
  maxCycle: number | null
  irregularity: Irregularity
  /** Newest first. */
  previousPeriods: PeriodData[]
  months: MonthSummary[]
}

/** Calendar days covered by a period; an open period (no end) covers at most `fallbackLen` days up to `today`. */
export function periodDaysOf(p: PeriodData, fallbackLen: number, today: string): string[] {
  const span = p.end ? dayDiff(p.start, p.end) + 1 : clamp(Math.min(fallbackLen, dayDiff(p.start, today) + 1), 1, MAX_PERIOD_SPAN)
  return Array.from({ length: Math.max(1, span) }, (_, i) => plus(p.start, i))
}

const monthOf = (iso: string): string => iso.slice(0, 7)

export function analyse(periods: PeriodData[], logs: CycleLogEntry[], today: string, fallbackPeriodLen = 5): Analytics {
  const ps = normalizePeriods(periods)
  const cycles = completedCycles(ps)
  const lengths = cycles.map((c) => c.length)
  const pLens = ps.map(periodLengthOf).filter((n): n is number => n !== null)
  const byMonth = new Map<string, MonthSummary>()
  const get = (m: string) => {
    let s = byMonth.get(m)
    if (!s) byMonth.set(m, (s = { month: m, periodDays: 0, loggedDays: 0, symptomDays: 0, cycleLength: null }))
    return s
  }
  for (const p of ps) for (const d of periodDaysOf(p, fallbackPeriodLen, today)) if (d <= today) get(monthOf(d)).periodDays++
  for (const c of cycles) get(monthOf(c.start)).cycleLength = c.length
  for (const l of logs) {
    if (!isISO(l.date) || l.date > today) continue
    const s = get(monthOf(l.date))
    s.loggedDays++
    if (l.symptoms.length > 0 || l.flow !== 'none' || !!l.other?.trim()) s.symptomDays++
  }
  return {
    periodCount: ps.length,
    cycles,
    avgCycle: lengths.length ? Math.round(avg(lengths)) : null,
    avgPeriod: pLens.length ? Math.round(avg(pLens)) : null,
    minCycle: lengths.length ? Math.min(...lengths) : null,
    maxCycle: lengths.length ? Math.max(...lengths) : null,
    irregularity: irregularity(lengths.slice(-6)),
    previousPeriods: [...ps].reverse(),
    months: [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month)),
  }
}

export interface PredictionSettings {
  profileCycleLength: number
  profilePeriodLength: number
  /** "Use my logged average" switch. Off keeps the profile's own lengths. */
  useLoggedAverage: boolean
}

export interface PredictedCycle {
  /** First day of the predicted period. */
  start: string
  periodEnd: string
  ovulation: string
  fertileStart: string
  fertileEnd: string
  pmsStart: string
  pmsEnd: string
}

export interface Predictions {
  cycleLength: number
  periodLength: number
  /** Latest logged (or profile) period start the estimates are anchored on. */
  lastStart: string
  /** The cycle that began at lastStart (its ovulation / fertile window may still be ahead), then the future ones. */
  cycles: PredictedCycle[]
  /** Index in `cycles` of the cycle that is running today. Earlier ones are not shown. */
  currentIndex: number
  nextPeriod: PredictedCycle
  daysToNextPeriod: number
  /** Current 1-based cycle day (wraps like the dial). */
  cycleDay: number
  usingLoggedAverage: boolean
}

/** Cycle length used for estimates, rounded and kept within 15..60. Needs 2 logged periods (one gap) to use history. */
export function effectiveLengths(periods: PeriodData[], s: PredictionSettings): { cycleLength: number; periodLength: number; usingLoggedAverage: boolean } {
  const a = analyse(periods, [], '9999-12-31')
  const useCycle = s.useLoggedAverage && a.avgCycle !== null
  const cycleLength = clamp(Math.round(useCycle ? (a.avgCycle as number) : s.profileCycleLength), MIN_CYCLE, MAX_CYCLE)
  const periodLength = capPeriod(Math.round(s.useLoggedAverage && a.avgPeriod !== null ? a.avgPeriod : s.profilePeriodLength), cycleLength)
  return { cycleLength, periodLength, usingLoggedAverage: useCycle }
}

/** A period never takes more than half the cycle, so ovulation always falls inside it. */
const capPeriod = (periodLength: number, cycleLength: number): number => clamp(periodLength, 1, Math.min(MAX_PERIOD_SPAN, Math.floor(cycleLength / 2)))

export function predictedCycleAt(start: string, cycleLength: number, rawPeriodLength: number): PredictedCycle {
  const periodLength = capPeriod(rawPeriodLength, cycleLength)
  const ov = ovulationDayFor(cycleLength, periodLength)
  const fertileEnd = Math.min(cycleLength, ov + 1)
  return {
    start,
    periodEnd: plus(start, periodLength - 1),
    ovulation: plus(start, ov - 1),
    fertileStart: plus(start, ov - 6),
    fertileEnd: plus(start, fertileEnd - 1),
    pmsStart: plus(start, cycleLength - PMS_DAYS),
    pmsEnd: plus(start, cycleLength - 1),
  }
}

/**
 * Estimates anchored on the newest period start. Returns null without any period. `horizonDays` limits how far
 * ahead of `today` cycles are generated (default one year).
 */
export function predict(periods: PeriodData[], s: PredictionSettings, today: string, horizonDays = 365): Predictions | null {
  const ps = normalizePeriods(periods).filter((p) => p.start <= today)
  if (ps.length === 0) return null
  const lastStart = ps[ps.length - 1].start
  const { cycleLength, periodLength, usingLoggedAverage } = effectiveLengths(ps, s)
  const elapsed = Math.max(0, dayDiff(lastStart, today))
  const done = Math.floor(elapsed / cycleLength)
  const cycles: PredictedCycle[] = []
  const limit = Math.min(DAY_GUARD, dayDiff(lastStart, today) + horizonDays)
  for (let n = 0; n * cycleLength <= limit; n++) cycles.push(predictedCycleAt(plus(lastStart, n * cycleLength), cycleLength, periodLength))
  const nextPeriod = cycles[done + 1] ?? predictedCycleAt(plus(lastStart, (done + 1) * cycleLength), cycleLength, periodLength)
  return {
    cycleLength,
    periodLength,
    lastStart,
    cycles,
    currentIndex: done,
    nextPeriod,
    daysToNextPeriod: dayDiff(today, nextPeriod.start),
    cycleDay: (elapsed % cycleLength) + 1,
    usingLoggedAverage,
  }
}

export type DayKind = 'period' | 'predictedPeriod' | 'ovulation' | 'fertile' | 'pms' | 'symptom'
export const KIND_ORDER: DayKind[] = ['period', 'predictedPeriod', 'ovulation', 'fertile', 'pms', 'symptom']
export const KIND_LABEL: Record<DayKind, string> = {
  period: 'Period (logged)',
  predictedPeriod: 'Predicted period (estimate)',
  ovulation: 'Estimated ovulation',
  fertile: 'Estimated fertile window',
  pms: 'Estimated PMS window',
  symptom: 'Symptoms logged',
}

export interface CalendarModel {
  kinds: (iso: string) => DayKind[]
}

function addRange(map: Map<string, Set<DayKind>>, from: string, to: string, kind: DayKind) {
  const n = Math.min(dayDiff(from, to), 120)
  for (let i = 0; i <= n; i++) {
    const k = plus(from, i)
    const s = map.get(k) ?? new Set<DayKind>()
    s.add(kind)
    map.set(k, s)
  }
}

/**
 * Which kinds apply to each date. Logged days always win over estimates: an estimated kind is dropped from a day
 * that already has a logged period. Estimates for dates before `today` are only kept for the running cycle.
 */
export function buildCalendar(periods: PeriodData[], logs: CycleLogEntry[], pred: Predictions | null, today: string, fallbackPeriodLen = 5): CalendarModel {
  const map = new Map<string, Set<DayKind>>()
  const ps = normalizePeriods(periods)
  for (const p of ps) {
    const days = periodDaysOf(p, pred?.periodLength ?? fallbackPeriodLen, today)
    addRange(map, days[0], days[days.length - 1], 'period')
  }
  const logged = new Set(map.keys())
  if (pred) {
    pred.cycles.forEach((c, i) => {
      if (i < pred.currentIndex) return
      // Cycle 0 is the one that already started (its period is the logged one).
      if (i > 0) addRange(map, c.start, c.periodEnd, 'predictedPeriod')
      addRange(map, c.ovulation, c.ovulation, 'ovulation')
      addRange(map, c.fertileStart, c.fertileEnd, 'fertile')
      addRange(map, c.pmsStart, c.pmsEnd, 'pms')
    })
    for (const [day, kinds] of map) {
      if (logged.has(day) && day <= today) {
        kinds.delete('predictedPeriod')
        kinds.delete('pms')
      }
    }
  }
  for (const l of logs) {
    if (l.symptoms.length > 0 || l.flow !== 'none' || l.other?.trim()) addRange(map, l.date, l.date, 'symptom')
  }
  return {
    kinds: (iso) => {
      const s = map.get(iso)
      return s ? KIND_ORDER.filter((k) => s.has(k)) : []
    },
  }
}

/** The single colour kind a day shows (the symptom marker is drawn separately as a dot). */
export const primaryKind = (kinds: DayKind[]): Exclude<DayKind, 'symptom'> | null =>
  (kinds.find((k) => k !== 'symptom') as Exclude<DayKind, 'symptom'> | undefined) ?? null

export const flowLogged = (f: Flow): boolean => f !== 'none'

/** Symptom ids that the cycle log owns inside the shared 'symptom' record (everything else there is left alone). */
const OWNED = new Set<string>([...SYMPTOM_IDS, 'flow', 'mood'])

/**
 * The 'symptom' daily record keeps feeding the Unlock_Engine and the Health chips. Cycle-log selections replace the
 * ids this module owns; ids set from the Health chips (energy, skin, temp) are kept.
 */
export function mergeSymptomSelection(existing: string[], log: CycleLogData): string[] {
  const kept = existing.filter((id) => !OWNED.has(id))
  const mine = [...log.symptoms]
  if (flowLogged(log.flow)) mine.push('flow')
  if (log.mood?.trim()) mine.push('mood')
  return [...new Set([...mine, ...kept])]
}

/** Personalised sentences from logged data only. Empty when there is nothing real to say. Never a diagnosis. */
export function insights(a: Analytics, logs: CycleLogEntry[], today: string): string[] {
  const out: string[] = []
  const recent = a.cycles.slice(-3)
  if (recent.length >= 2) {
    out.push(`Your last ${recent.length} cycles averaged ${Math.round(avg(recent.map((c) => c.length)))} days.`)
  } else if (a.cycles.length === 1) {
    out.push(`Your logged cycle lasted ${a.cycles[0].length} days. Log another period to see an average.`)
  }
  if (a.avgPeriod !== null) out.push(`Your periods have lasted about ${a.avgPeriod} ${a.avgPeriod === 1 ? 'day' : 'days'} on average.`)
  if (a.cycles.length >= 2) {
    out.push(
      a.irregularity.variation === 0
        ? 'Your logged cycles were all the same length.'
        : `Your cycle lengths varied by ${a.irregularity.variation} days (from ${a.minCycle} to ${a.maxCycle}).`,
    )
  }
  if (a.irregularity.irregular) {
    out.push(a.irregularity.reasons.join(' ') + ' Cycles can vary for many reasons.')
    if (a.irregularity.large) out.push('If this pattern is new for you or worries you, it may be worth mentioning to a doctor.')
  }
  const counts = new Map<string, number>()
  const past = logs.filter((l) => l.date <= today)
  for (const l of past) for (const s of l.symptoms) counts.set(s, (counts.get(s) ?? 0) + 1)
  const top = [...counts.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0]
  if (top && past.length >= 3) out.push(`${symptomLabel(top[0])} was your most logged symptom (${top[1]} of ${past.length} logged days).`)
  return out
}

export interface MonthComparison {
  current: MonthSummary
  previous: MonthSummary
}
/** The latest month with data against the month before it (calendar months, only when both exist). */
export function compareMonths(months: MonthSummary[]): MonthComparison | null {
  if (months.length < 2) return null
  const [previous, current] = months.slice(-2)
  const [y, m] = current.month.split('-').map(Number)
  const prevKey = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
  return previous.month === prevKey ? { current, previous } : null
}

export const fmtMonth = (key: string): string =>
  parseISO(`${key}-01`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })

