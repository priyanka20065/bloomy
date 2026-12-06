/**
 * Mood & Journal logic: pure functions plus the reusable `saveMoodLog` writer. Notes describe only what the person
 * logged. Nothing here diagnoses, and every insight needs a minimum sample before it shows.
 *
 * Exports: MOOD_IDS, MoodId, Valence, MoodDef, MOODS, moodDef, isMoodId, LOW_MOODS, EMOTION_TAGS, MAX_TAGS, TAG_RE, SOURCES,
 * MoodSource, slugifyTag, tagLabel, MoodData, MoodEntry, cleanMood, buildMoodLog, saveMoodLog, moodReaction, SUPPORT_NOTE,
 * sortEntries, dominantMood, groupByDate, dominantByDay, inRange, distribution, TrendPoint, intensityTrend, TagCount,
 * tagFrequency, phaseOnDate, PhaseMood, moodByPhase, MIN_MOOD_DAYS, MIN_GROUP_DAYS, SHORT_SLEEP_HOURS, SleepSplit,
 * moodVsSleep, energyVsSleep, MoodInsightInput, moodInsights, monthDays.
 * Phase 6B (Voice Diary) reuses MOODS, EMOTION_TAGS, slugifyTag, cleanMood and saveMoodLog.
 */
import { addDays, daysBetween, parseISO, toISO } from './dates'
import { phaseForDay, type PhaseKey } from './cycle'
import { emitRecordSaved } from './bunny/activity'
import type { BunnyState } from './bunny/states'
import { newClientId, records, type RecordView } from './records'
import type { Insight } from './wellness'
import { windowDays } from './wellness'

export const MOOD_IDS = ['happy', 'excited', 'calm', 'okay', 'sad', 'anxious', 'stressed', 'irritated', 'tired'] as const
export type MoodId = (typeof MOOD_IDS)[number]
export type Valence = 'positive' | 'neutral' | 'negative'
export interface MoodDef {
  id: MoodId
  label: string
  emoji: string
  /** Pastel Tailwind background (tokens only). Every mood also has an emoji and a label, so colour is never the only cue. */
  color: string
  /** Positive, neutral or negative. Used only to compare days; never shown as a score. */
  valence: Valence
}
export const MOODS: readonly MoodDef[] = [
  { id: 'happy', label: 'Happy', emoji: '😊', color: 'bg-peach', valence: 'positive' },
  { id: 'excited', label: 'Excited', emoji: '🤩', color: 'bg-primary-fixed', valence: 'positive' },
  { id: 'calm', label: 'Calm', emoji: '😌', color: 'bg-sage', valence: 'positive' },
  { id: 'okay', label: 'Okay', emoji: '🙂', color: 'bg-mist', valence: 'neutral' },
  { id: 'sad', label: 'Sad', emoji: '😢', color: 'bg-lavender', valence: 'negative' },
  { id: 'anxious', label: 'Anxious', emoji: '😟', color: 'bg-secondary-fixed', valence: 'negative' },
  { id: 'stressed', label: 'Stressed', emoji: '😣', color: 'bg-blush', valence: 'negative' },
  { id: 'irritated', label: 'Irritated', emoji: '😠', color: 'bg-error-container', valence: 'negative' },
  { id: 'tired', label: 'Tired', emoji: '😴', color: 'bg-oat', valence: 'negative' },
]
export const moodDef = (id: string | undefined): MoodDef | undefined => MOODS.find((m) => m.id === id)
export const isMoodId = (v: unknown): v is MoodId => typeof v === 'string' && (MOOD_IDS as readonly string[]).includes(v)
/** Moods that count as a lower day for gentle comparisons. */
export const LOW_MOODS: readonly MoodId[] = ['sad', 'anxious', 'stressed', 'irritated', 'tired']

export const EMOTION_TAGS = [
  'grateful', 'hopeful', 'lonely', 'overwhelmed', 'energetic', 'restless', 'loved', 'proud',
  'bored', 'nervous', 'content', 'frustrated', 'peaceful', 'motivated', 'sensitive', 'homesick',
] as const
export const MAX_TAGS = 12
export const TAG_RE = /^[a-z][a-z0-9_-]{0,29}$/
export const SOURCES = ['manual', 'voice', 'checkin'] as const
export type MoodSource = (typeof SOURCES)[number]

/** Custom tag text to the stored form: lower case, spaces to '-', only a-z 0-9 _ -, starts with a letter, at most 30 characters. '' when nothing is left. */
export function slugifyTag(raw: string): string {
  const s = raw
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/^[^a-z]+/, '')
    .slice(0, 30)
  return TAG_RE.test(s) ? s : ''
}
export const tagLabel = (tag: string): string => tag.replace(/[-_]+/g, ' ')

export interface MoodData extends Record<string, unknown> {
  mood: MoodId
  intensity?: number
  time?: string
  tags?: string[]
  note?: string
  source?: MoodSource
}
export interface MoodEntry extends MoodData {
  id: string
  date: string
  createdAt?: string
}
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/
/** Drops empty and invalid optional fields, slugifies and de-duplicates tags. Returns null when `mood` is not valid. */
export function cleanMood(d: Partial<MoodData> & { mood?: unknown }): MoodData | null {
  if (!isMoodId(d.mood)) return null
  const out: MoodData = { mood: d.mood }
  if (typeof d.intensity === 'number' && Number.isInteger(d.intensity) && d.intensity >= 1 && d.intensity <= 5) out.intensity = d.intensity
  if (typeof d.time === 'string' && HHMM_RE.test(d.time)) out.time = d.time
  const tags = [...new Set((d.tags ?? []).map((t) => slugifyTag(String(t))).filter(Boolean))].slice(0, MAX_TAGS)
  if (tags.length) out.tags = tags
  const note = typeof d.note === 'string' ? d.note.trim().slice(0, 2000) : ''
  if (note) out.note = note
  if (d.source && (SOURCES as readonly string[]).includes(d.source)) out.source = d.source
  return out
}

/** Validates a mood_log payload against the server contract: the cleaned data, or an error string. */
export function buildMoodLog(d: Partial<MoodData> & { mood?: unknown }): { data: MoodData } | { error: string } {
  const data = cleanMood(d)
  if (!data) return { error: 'Pick how you feel first' }
  if (typeof d.note === 'string' && d.note.trim().length > 2000) return { error: 'Notes can be at most 2,000 characters' }
  return { data }
}
/** Creates one mood_log record (many per day). Throws on failure; callers show their own error. */
export async function saveMoodLog(date: string, data: Partial<MoodData>): Promise<RecordView<MoodData>> {
  const clean = cleanMood(data)
  if (!clean) throw new Error('Pick how you feel first')
  const saved = await records.create<MoodData>('mood_log', { clientId: newClientId(), date, data: clean })
  emitRecordSaved('mood_log')
  return saved
}

const COMFORT = [
  'That sounds like a heavy one. I am right here with you.',
  'Thank you for telling me. Be gentle with yourself today.',
  'Soft days happen. A slow breath and a sip of water can help.',
]
const CHEER = ['I love that for you!', 'Your good mood makes my ears wiggle.', 'What a lovely feeling to have today.']
/** Bunny reaction for a freshly logged mood, or null (okay) for no reaction. */
export function moodReaction(mood: MoodId, rng: () => number = Math.random): { state: BunnyState; line: string } | null {
  const pick = (xs: string[]) => xs[Math.floor(rng() * xs.length)]
  if (mood === 'happy' || mood === 'calm') return { state: 'happy', line: pick(CHEER) }
  if (mood === 'excited') return { state: 'excited', line: pick(CHEER) }
  if (mood === 'okay') return null
  return { state: 'sad', line: pick(COMFORT) }
}
export const SUPPORT_NOTE =
  'If things feel heavy, talking to someone you trust or a professional can help. If you are in danger, contact local emergency services.'

/** Ascending by date, then time (when both have one), then creation time; otherwise the given order. */
export function sortEntries<T extends { date: string; time?: string; createdAt?: string }>(list: readonly T[]): T[] {
  return list
    .map((e, i) => ({ e, i }))
    .sort((a, b) => {
      if (a.e.date !== b.e.date) return a.e.date < b.e.date ? -1 : 1
      if (a.e.time && b.e.time && a.e.time !== b.e.time) return a.e.time < b.e.time ? -1 : 1
      const ca = a.e.createdAt ?? ''
      const cb = b.e.createdAt ?? ''
      if (ca !== cb) return ca < cb ? -1 : 1
      return a.i - b.i
    })
    .map((x) => x.e)
}

/** Most frequent mood of one day's entries; ties go to the tied mood logged latest. `entries` must be in time order (see sortEntries). */
export function dominantMood(entries: readonly { mood: MoodId }[]): MoodId | null {
  if (entries.length === 0) return null
  const count = new Map<MoodId, number>()
  const last = new Map<MoodId, number>()
  entries.forEach((e, i) => {
    count.set(e.mood, (count.get(e.mood) ?? 0) + 1)
    last.set(e.mood, i)
  })
  let best: MoodId | null = null
  for (const [m, c] of count) {
    if (best === null) best = m
    else {
      const bc = count.get(best) ?? 0
      if (c > bc || (c === bc && (last.get(m) ?? 0) > (last.get(best) ?? 0))) best = m
    }
  }
  return best
}
export function groupByDate<T extends { date: string }>(list: readonly T[]): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const e of list) map.set(e.date, [...(map.get(e.date) ?? []), e])
  return map
}
export function dominantByDay(entries: readonly MoodEntry[]): Map<string, MoodId> {
  const out = new Map<string, MoodId>()
  for (const [d, list] of groupByDate(sortEntries(entries))) {
    const m = dominantMood(list)
    if (m) out.set(d, m)
  }
  return out
}
export function inRange<T extends { date: string }>(list: readonly T[], from: string, to: string): T[] {
  return list.filter((e) => e.date >= from && e.date <= to)
}

/** Count per mood. The counts add up to the number of entries with a valid mood. */
export function distribution(entries: readonly { mood: string }[]): Record<MoodId, number> {
  const out = Object.fromEntries(MOOD_IDS.map((m) => [m, 0])) as Record<MoodId, number>
  for (const e of entries) if (isMoodId(e.mood)) out[e.mood] += 1
  return out
}
export interface TrendPoint {
  date: string
  value: number | null
}
/** Average intensity per day over `days` (null on days without a rated entry). */
export function intensityTrend(entries: readonly MoodEntry[], days: readonly string[]): TrendPoint[] {
  const by = groupByDate(entries)
  return days.map((date) => {
    const v = (by.get(date) ?? []).map((e) => e.intensity).filter((n): n is number => typeof n === 'number')
    return { date, value: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null }
  })
}
export interface TagCount {
  tag: string
  count: number
}
/** Most used tags first; ties alphabetical. */
export function tagFrequency(entries: readonly { tags?: string[] }[], limit = 5): TagCount[] {
  const c = new Map<string, number>()
  for (const e of entries) for (const t of new Set(e.tags ?? [])) c.set(t, (c.get(t) ?? 0) + 1)
  return [...c].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)).slice(0, limit)
}

/** Cycle phase of `date` from the logged period starts, or null when no start precedes it closely enough. */
export function phaseOnDate(date: string, starts: readonly string[], cycleLength: number, periodLength: number): PhaseKey | null {
  const prior = starts.filter((s) => s <= date).sort().pop()
  if (!prior || cycleLength <= 0) return null
  const day = daysBetween(parseISO(prior), parseISO(date)) + 1
  if (day > cycleLength + 7) return null
  return phaseForDay(Math.min(day, cycleLength), cycleLength, periodLength)
}
export interface PhaseMood {
  phase: PhaseKey
  entries: number
  days: number
  dominant: MoodId | null
}
/** Mood by cycle phase. Entries on days without a known phase are left out. */
export function moodByPhase(entries: readonly MoodEntry[], phaseOf: (date: string) => PhaseKey | null): PhaseMood[] {
  const order: PhaseKey[] = ['menstrual', 'follicular', 'ovulation', 'luteal']
  const buckets = new Map<PhaseKey, MoodEntry[]>()
  for (const e of sortEntries(entries)) {
    const p = phaseOf(e.date)
    if (p) buckets.set(p, [...(buckets.get(p) ?? []), e])
  }
  return order
    .filter((p) => buckets.has(p))
    .map((phase) => {
      const list = buckets.get(phase) ?? []
      const counts = distribution(list)
      const top = MOOD_IDS.reduce<MoodId | null>((b, m) => (counts[m] > (b ? counts[b] : 0) ? m : b), null)
      return { phase, entries: list.length, days: new Set(list.map((e) => e.date)).size, dominant: top }
    })
}

export const MIN_MOOD_DAYS = 5
export const MIN_GROUP_DAYS = 3
/** Sleep below this many hours counts as "shorter" in the comparisons below. */
export const SHORT_SLEEP_HOURS = 7
const VALENCE_SCORE: Record<Valence, number> = { positive: 1, neutral: 0, negative: -1 }
const valenceOf = (m: MoodId): number => VALENCE_SCORE[moodDef(m)?.valence ?? 'neutral']
const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length
export interface SleepSplit {
  shortDays: number
  enoughDays: number
  /** Average mood valence (-1..1) on the days after shorter / enough sleep; null when too few days. */
  shortAvg: number | null
  enoughAvg: number | null
}
/** Compares days by sleep length. `sleepHours` is keyed by the wake date, which is the day the mood belongs to. */
export function moodVsSleep(dominant: ReadonlyMap<string, MoodId>, sleepHours: ReadonlyMap<string, number>): SleepSplit {
  const short: number[] = []
  const enough: number[] = []
  for (const [d, m] of dominant) {
    const h = sleepHours.get(d)
    if (h === undefined) continue
    ;(h < SHORT_SLEEP_HOURS ? short : enough).push(valenceOf(m))
  }
  return {
    shortDays: short.length,
    enoughDays: enough.length,
    shortAvg: short.length >= MIN_GROUP_DAYS ? mean(short) : null,
    enoughAvg: enough.length >= MIN_GROUP_DAYS ? mean(enough) : null,
  }
}
/** Average energy (1..5) on shorter vs enough sleep days. Null on either side with fewer than MIN_GROUP_DAYS days. */
export function energyVsSleep(energy: ReadonlyMap<string, number>, sleepHours: ReadonlyMap<string, number>): { short: number; enough: number } | null {
  const s: number[] = []
  const e: number[] = []
  for (const [d, en] of energy) {
    const h = sleepHours.get(d)
    if (h === undefined) continue
    ;(h < SHORT_SLEEP_HOURS ? s : e).push(en)
  }
  return s.length >= MIN_GROUP_DAYS && e.length >= MIN_GROUP_DAYS ? { short: mean(s), enough: mean(e) } : null
}

export interface MoodInsightInput {
  entries: readonly MoodEntry[]
  today: string
  /** Window length in days, 7 or 30. */
  days: number
  sleepHours?: ReadonlyMap<string, number>
  /** Energy 1..5 per date (sleep_log morningEnergy, else wellness_log energy). */
  energy?: ReadonlyMap<string, number>
}
/** Gentle notes from the person's own entries. Each needs a minimum sample and avoids any clinical wording. */
export function moodInsights(input: MoodInsightInput): Insight[] {
  const { today, days } = input
  const win = windowDays(today, days)
  const entries = inRange(input.entries, win[0], win[win.length - 1])
  const dom = dominantByDay(entries)
  const out: Insight[] = []
  if (dom.size < MIN_MOOD_DAYS) return out
  const counts = distribution(entries)
  const top = MOOD_IDS.reduce((b, m) => (counts[m] > counts[b] ? m : b), MOOD_IDS[0])
  if (counts[top] / entries.length >= 0.4 && counts[top] >= 3) {
    out.push({ id: 'top-mood', text: `Most of the moods you logged in this period were ${moodDef(top)?.label.toLowerCase()}.` })
  }
  const tags = tagFrequency(entries, 1)[0]
  if (tags && tags.count >= 3) out.push({ id: 'top-tag', text: `"${tagLabel(tags.tag)}" showed up in ${tags.count} of your entries.` })
  if (input.sleepHours) {
    const split = moodVsSleep(dom, input.sleepHours)
    if (split.shortAvg !== null && split.enoughAvg !== null && split.shortAvg <= split.enoughAvg - 0.5) {
      out.push({ id: 'mood-sleep', text: 'Your mood tended to be lower on days after shorter sleep.' })
    }
    if (input.energy) {
      const e = energyVsSleep(input.energy, input.sleepHours)
      if (e && e.short <= e.enough - 0.75) out.push({ id: 'energy-sleep', text: 'You reported lower energy on several days when your sleep duration was shorter.' })
    }
  }
  return out
}

/** Month grid helper: the ISO dates from the first to the last day of `month` (a date inside it). */
export function monthDays(month: string): string[] {
  const d = parseISO(month)
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  return Array.from({ length: last }, (_, i) => toISO(addDays(new Date(d.getFullYear(), d.getMonth(), 1), i)))
}
